import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest'
import CheckInAreaForm from './CheckInArea'
import {sliderMeters} from './checkInRadius'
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
const location=vi.hoisted(()=>vi.fn())
vi.mock('../../api/location',async original=>({...await original<typeof import('../../api/location')>(),currentLocation:location}))

const settings:OrganizationSettings={id:'org',name:'Studio',slug:'studio',reservationDays:7,location:null,logoPhotoId:null,checkInArea:null,version:3,role:'owner'}
const weimer={label:'Weimer Hall',latitude:29.6478,longitude:-82.3473,radiusMeters:1600}
const saveSettings=vi.fn()
const run:Run=async(_key,task)=>task({saveSettings} as never,'request-1')
function open(area:OrganizationSettings['checkInArea']=null){const user=userEvent.setup();render(<CheckInAreaForm settings={{...settings,checkInArea:area}} busy={false} run={run}/>);return user}
const saved=()=>saveSettings.mock.calls[0][0]

beforeEach(()=>{vi.clearAllMocks();vi.unstubAllEnvs();maps.importLibrary.mockImplementation(async(name:string)=>name==='maps'?{Map:maps.Map,Circle:maps.Circle}:{})})
afterEach(cleanup)

const toggle=()=>screen.getByLabelText(/Only allow check-out and return inside this area/)
const slider=()=>screen.getByRole('slider',{name:'Radius'})
/** Moves the slider to the position nearest `meters`, as a person dragging it would. */
function slideTo(meters:number){let position=0;while(position<1000&&sliderMeters(position)<meters)position++;fireEvent.change(slider(),{target:{value:String(position)}})}

describe('Equipment check-in area without a maps key',()=>{
  it('places the area at the admin’s current location and saves it with the slider’s radius',async()=>{
    location.mockResolvedValue({latitude:29.64781234567,longitude:-82.3473,accuracyMeters:20})
    const user=open();expect(screen.getByLabelText(/Place name/)).toBeDisabled();expect(slider()).toBeDisabled()
    expect(screen.queryByLabelText('Latitude')).not.toBeInTheDocument()
    await user.click(toggle());await user.type(screen.getByLabelText(/Place name/),'  Weimer Hall ')
    await user.click(screen.getByRole('button',{name:'Use my current location'}))
    slideTo(1600);expect(screen.getByText('1,600 m · about 1.0 miles')).toBeInTheDocument()
    await user.click(screen.getByRole('button',{name:'Save check-in area'}))
    expect(saved()).toEqual({name:'Studio',reservationDays:7,version:3,checkInArea:{...weimer,latitude:29.6478123},requestId:'request-1'})
    expect(maps.importLibrary).not.toHaveBeenCalled()
  })
  it('lifts the limit when it is turned off',async()=>{
    const user=open(weimer);expect(screen.getByLabelText(/Place name/)).toHaveValue('Weimer Hall')
    expect(screen.getByRole('button',{name:'Save check-in area'})).toBeDisabled()
    await user.click(toggle());expect(screen.getByText('Unsaved changes')).toBeInTheDocument();expect(slider()).toBeDisabled()
    await user.click(screen.getByRole('button',{name:'Save check-in area'}))
    expect(saved()).toMatchObject({checkInArea:null})
  })
  it('asks for the place name first, then the center, and saves nothing',async()=>{
    const user=open();await user.click(toggle());await user.click(screen.getByRole('button',{name:'Save check-in area'}))
    const name=screen.getByLabelText(/Place name/)
    expect(name).toHaveAttribute('aria-invalid','true');expect(name).toHaveAccessibleDescription(/Name the place members should be near/);expect(name).toHaveFocus()
    await user.type(name,'Studio B');await user.click(screen.getByRole('button',{name:'Save check-in area'}))
    expect(screen.getByText('Use your current location to place the area.')).toBeInTheDocument();expect(screen.getByRole('button',{name:'Use my current location'})).toHaveFocus()
    expect(saveSettings).not.toHaveBeenCalled()
  })
  it('discards edits back to the saved area',async()=>{
    const user=open(weimer);await user.clear(screen.getByLabelText(/Place name/));await user.type(screen.getByLabelText(/Place name/),'Studio');slideTo(300)
    await user.click(screen.getByRole('button',{name:'Discard'}))
    expect(screen.getByLabelText(/Place name/)).toHaveValue('Weimer Hall');expect(slider()).toHaveAttribute('aria-valuetext','1,600 m · about 1.0 miles');expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument()
  })
})

describe('Equipment check-in area on Google Maps',()=>{
  beforeEach(()=>vi.stubEnv('NEXT_PUBLIC_GOOGLE_MAPS_API_KEY','browser-key'))
  it('places the circle by clicking the map and resizes it by dragging its edge',async()=>{
    const user=open();await user.click(toggle())
    await waitFor(()=>expect(maps.Circle.last).toBeDefined());expect(maps.setOptions).toHaveBeenCalledWith({key:'browser-key',v:'weekly'})
    await user.type(screen.getByLabelText(/Place name/),'Weimer Hall')
    await user.click(screen.getByRole('button',{name:'Save check-in area'}))
    expect(screen.getByText('Search for a place, click the map or use your current location to place the area.')).toBeInTheDocument();expect(saveSettings).not.toHaveBeenCalled()
    act(()=>maps.Map.last.listeners.click({latLng:maps.point(29.64781234567,-82.3473)}))
    act(()=>maps.Circle.last.setRadius(812.4));expect(slider()).toHaveAttribute('aria-valuetext','812 m')
    act(()=>maps.Circle.last.setRadius(50000));expect(slider()).toHaveAttribute('aria-valuetext','20,000 m · about 12.4 miles')
    await user.click(screen.getByRole('button',{name:'Save check-in area'}))
    expect(saved().checkInArea).toEqual({label:'Weimer Hall',latitude:29.6478123,longitude:-82.3473,radiusMeters:20000})
  })
  it('resizes the circle when the slider moves',async()=>{
    open(weimer);await waitFor(()=>expect(maps.Circle.last).toBeDefined())
    expect(maps.Circle.last.getRadius()).toBe(1600)
    slideTo(750);expect(maps.Circle.last.getRadius()).toBe(750)
  })
  it('says when address search is refused instead of failing silently',async()=>{
    // `new` on a function that returns an object yields that object: a plain element stands in for <gmp-place-autocomplete>.
    function PlaceAutocompleteElement(){const element=document.createElement('div');element.dataset.search='';return element}
    maps.importLibrary.mockImplementation(async(name:string)=>name==='maps'?{Map:maps.Map,Circle:maps.Circle}:{PlaceAutocompleteElement})
    open(weimer);await waitFor(()=>expect(document.querySelector('[data-search]')).not.toBeNull())
    act(()=>{document.querySelector('[data-search]')!.dispatchEvent(new Event('gmp-error'))})
    expect(screen.getByText('Address search isn’t available right now. Click the map or use your current location instead.').closest('[role="status"]')).toBeInTheDocument()
    expect(document.querySelector('[data-search]')).toBeNull();expect(screen.getByText(/^Click the map to set the center\./)).toBeInTheDocument()
  })
  it('falls back to the current location when the map cannot load',async()=>{
    maps.importLibrary.mockRejectedValue(new Error('network'))
    open(weimer)
    expect(await screen.findByText('The map couldn’t load. The area is centered where you were when you last used your current location.')).toBeInTheDocument()
    expect(screen.queryByLabelText('Latitude')).not.toBeInTheDocument()
  })
})
