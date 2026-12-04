import {act,cleanup,render,screen,waitFor} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest'
import CheckInAreaForm from './CheckInArea'
import type {OrganizationSettings} from '../../types/accounts'
import type {Run} from './JoinMethods'

/** A stand-in for google.maps: records listeners so tests can play the part of the person dragging and clicking. */
const maps=vi.hoisted(()=>{
  type Listener=(event?:unknown)=>void
  const point=(lat:number,lng:number)=>({lat:()=>lat,lng:()=>lng})
  class Circle{static last:Circle;listeners:Record<string,Listener>={};center:{lat:()=>number;lng:()=>number};radius:number;visible:boolean
    constructor(o:{center:{lat:number;lng:number};radius:number;visible:boolean}){this.center=point(o.center.lat,o.center.lng);this.radius=o.radius;this.visible=o.visible;Circle.last=this}
    addListener(name:string,fn:Listener){this.listeners[name]=fn;return {remove:()=>undefined}}
    getCenter(){return this.center} getRadius(){return this.radius} getVisible(){return this.visible} getBounds(){return null}
    setCenter(c:{lat:number|(()=>number);lng:number|(()=>number)}){this.center=typeof c.lat==='function'?c as never:point(c.lat as number,c.lng as number);this.listeners.center_changed?.()}
    setRadius(r:number){this.radius=r;this.listeners.radius_changed?.()} setVisible(v:boolean){this.visible=v} setMap(){}}
  // Like Google Maps, the fake replaces whatever was inside its node.
  class Map{static last:Map;listeners:Record<string,Listener>={};constructor(node:HTMLElement){node.replaceChildren(document.createElement('div'));Map.last=this}addListener(name:string,fn:Listener){this.listeners[name]=fn;return {remove:()=>undefined}}fitBounds(){}panTo(){}}
  return {Circle,Map,point,setOptions:vi.fn(),importLibrary:vi.fn()}
})
vi.mock('@googlemaps/js-api-loader',()=>({setOptions:maps.setOptions,importLibrary:maps.importLibrary}))

const settings:OrganizationSettings={id:'org',name:'Studio',slug:'studio',reservationDays:7,location:null,logoPhotoId:null,checkInArea:null,version:3,role:'owner'}
const weimer={label:'Weimer Hall',latitude:29.6478,longitude:-82.3473,radiusMeters:1600}
const saveSettings=vi.fn()
const run:Run=async(_key,task)=>task({saveSettings} as never,'request-1')
function open(area:OrganizationSettings['checkInArea']=null){const user=userEvent.setup();render(<CheckInAreaForm settings={{...settings,checkInArea:area}} busy={false} run={run}/>);return user}
const saved=()=>saveSettings.mock.calls[0][0]

beforeEach(()=>{vi.clearAllMocks();vi.unstubAllEnvs();maps.importLibrary.mockImplementation(async(name:string)=>name==='maps'?{Map:maps.Map,Circle:maps.Circle}:{})})
afterEach(cleanup)

describe('Equipment check-in area without a maps key',()=>{
  it('saves a typed area with the organization’s current name and reservation limit',async()=>{
    const user=open();expect(screen.queryByLabelText('Latitude')).not.toBeInTheDocument()
    await user.click(screen.getByLabelText(/Only allow check-out and return inside an area/))
    await user.type(screen.getByLabelText('Latitude'),'29.6478');await user.type(screen.getByLabelText('Longitude'),'-82.3473')
    await user.type(screen.getByLabelText(/Place name/),'  Weimer Hall ');await user.clear(screen.getByLabelText(/Radius/));await user.type(screen.getByLabelText(/Radius/),'1600')
    expect(screen.getByText(/About 1\.0 miles\./)).toBeInTheDocument()
    await user.click(screen.getByRole('button',{name:'Save check-in area'}))
    expect(saved()).toEqual({name:'Studio',reservationDays:7,version:3,checkInArea:weimer,requestId:'request-1'})
    expect(maps.importLibrary).not.toHaveBeenCalled()
  })
  it('lifts the limit when it is turned off',async()=>{
    const user=open(weimer);expect(screen.getByLabelText('Latitude')).toHaveValue('29.6478')
    expect(screen.getByRole('button',{name:'Save check-in area'})).toBeDisabled()
    await user.click(screen.getByLabelText(/Only allow check-out and return inside an area/));expect(screen.getByText('Unsaved changes')).toBeInTheDocument()
    await user.click(screen.getByRole('button',{name:'Save check-in area'}))
    expect(saved()).toMatchObject({checkInArea:null})
  })
  it('shows each mistake under its field and saves nothing',async()=>{
    const user=open(weimer),radius=screen.getByLabelText(/Radius/)
    await user.clear(radius);await user.type(radius,'20');await user.click(screen.getByRole('button',{name:'Save check-in area'}))
    expect(radius).toHaveAttribute('aria-invalid','true');expect(radius).toHaveAccessibleDescription('The radius must be a whole number from 50 to 20,000 meters.');expect(radius).toHaveFocus()
    await user.clear(screen.getByLabelText('Latitude'));await user.type(screen.getByLabelText('Latitude'),'95');await user.click(screen.getByRole('button',{name:'Save check-in area'}))
    expect(screen.getByLabelText('Latitude')).toHaveAccessibleDescription('Enter a latitude from -90 to 90.')
    expect(saveSettings).not.toHaveBeenCalled()
  })
  it('discards edits back to the saved area',async()=>{
    const user=open(weimer);await user.clear(screen.getByLabelText(/Place name/));await user.type(screen.getByLabelText(/Place name/),'Studio');await user.click(screen.getByRole('button',{name:'Discard'}))
    expect(screen.getByLabelText(/Place name/)).toHaveValue('Weimer Hall');expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument()
  })
})

describe('Equipment check-in area on Google Maps',()=>{
  beforeEach(()=>vi.stubEnv('NEXT_PUBLIC_GOOGLE_MAPS_API_KEY','browser-key'))
  it('places the circle by clicking the map and resizes it by dragging its edge',async()=>{
    const user=open();await user.click(screen.getByLabelText(/Only allow check-out and return inside an area/))
    await waitFor(()=>expect(maps.Circle.last).toBeDefined());expect(maps.setOptions).toHaveBeenCalledWith({key:'browser-key',v:'weekly'})
    expect(screen.queryByLabelText('Latitude')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button',{name:'Save check-in area'}))
    expect(screen.getByText('Search for an address, click the map or use your current location to place the area.')).toBeInTheDocument();expect(saveSettings).not.toHaveBeenCalled()
    act(()=>maps.Map.last.listeners.click({latLng:maps.point(29.64781234567,-82.3473)}))
    act(()=>maps.Circle.last.setRadius(812.4))
    expect(screen.getByLabelText(/Radius/)).toHaveValue(812);expect(screen.getByText('Center 29.64781, -82.34730')).toBeInTheDocument()
    act(()=>maps.Circle.last.setRadius(50000));expect(screen.getByLabelText(/Radius/)).toHaveValue(20000)
    await user.type(screen.getByLabelText(/Place name/),'Weimer Hall');await user.click(screen.getByRole('button',{name:'Save check-in area'}))
    expect(saved().checkInArea).toEqual({label:'Weimer Hall',latitude:29.6478123,longitude:-82.3473,radiusMeters:20000})
  })
  it('moves the circle when the radius is typed',async()=>{
    const user=open(weimer);await waitFor(()=>expect(maps.Circle.last).toBeDefined())
    expect(maps.Circle.last.getRadius()).toBe(1600)
    await user.clear(screen.getByLabelText(/Radius/));await user.type(screen.getByLabelText(/Radius/),'750');expect(maps.Circle.last.getRadius()).toBe(750)
  })
  it('says when address search is refused instead of failing silently',async()=>{
    // `new` on a function that returns an object yields that object: a plain element stands in for <gmp-place-autocomplete>.
    function PlaceAutocompleteElement(){const element=document.createElement('div');element.dataset.search='';return element}
    maps.importLibrary.mockImplementation(async(name:string)=>name==='maps'?{Map:maps.Map,Circle:maps.Circle}:{PlaceAutocompleteElement})
    open(weimer);await waitFor(()=>expect(document.querySelector('[data-search]')).not.toBeNull())
    act(()=>{document.querySelector('[data-search]')!.dispatchEvent(new Event('gmp-error'))})
    expect(screen.getByRole('status')).toHaveTextContent('Address search isn’t available right now. Click the map or use your current location instead.')
    expect(document.querySelector('[data-search]')).toBeNull();expect(screen.getByText(/^Click the map to set the center\./)).toBeInTheDocument()
  })
  it('falls back to coordinates when the map cannot load',async()=>{
    maps.importLibrary.mockRejectedValue(new Error('network'))
    open(weimer)
    expect(await screen.findByText('The map couldn’t load. Enter the area’s coordinates instead.')).toBeInTheDocument()
    expect(screen.getByLabelText('Latitude')).toHaveValue('29.6478')
  })
})
