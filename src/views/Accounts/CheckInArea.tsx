/// <reference types="google.maps" />
/* global google */
'use client'
import {useEffect,useRef,useState,type FormEvent,type RefObject} from 'react'
import {importLibrary,setOptions} from '@googlemaps/js-api-loader'
import type {OrganizationSettings} from '../../types/accounts'
import {checkInRadiusLimits,formatDistance,normalizeCheckInArea,type CheckInArea} from '../../types/campus'
import {currentLocation,LocationError} from '../../api/location'
import {FieldError} from '../../components/workspace/WorkspaceUI'
import {firstProblem,invalidProps,isBlank,notWholeNumber,type FieldProblem} from '../../components/workspace/fieldCheck'
import ConfirmDialog from '../../components/workspace/ConfirmDialog'
import {useUnsavedGuard} from '../../components/workspace/useUnsavedGuard'
import type {Run} from './JoinMethods'

type Point={latitude:number;longitude:number}
type Field='label'|'radius'|'latitude'|'longitude'|'center'
const DEFAULT_RADIUS=500
const {min:MIN_RADIUS,max:MAX_RADIUS}=checkInRadiusLimits
const round=(n:number)=>Math.round(n*1e7)/1e7
const coordinate=(text:string,limit:number)=>{const n=Number(text.trim());return text.trim()&&Number.isFinite(n)&&Math.abs(n)<=limit?n:null}
const notCoordinate=(limit:number)=>(input:HTMLInputElement)=>coordinate(input.value,limit)===null

/** The browser key for Google Maps, fixed at build time. Without one, admins type the area's coordinates. */
function mapsApiKey(){return process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY?.trim()||null}

/**
 * Where members may check equipment out and return it. Admins place one circle on a Google map (or type its
 * coordinates when maps are unavailable); turning the limit off lets handoffs happen anywhere.
 */
export default function CheckInAreaForm({settings,busy,run}:{settings:OrganizationSettings;busy:boolean;run:Run}){
  const saved=settings.checkInArea
  const [enabled,setEnabled]=useState(!!saved),[label,setLabel]=useState(saved?.label??''),[radius,setRadius]=useState(String(saved?.radiusMeters??DEFAULT_RADIUS))
  const [lat,setLat]=useState(saved?String(saved.latitude):''),[lng,setLng]=useState(saved?String(saved.longitude):'')
  const [problem,setProblem]=useState<FieldProblem<Field>|null>(null),[locating,setLocating]=useState(false),[locateError,setLocateError]=useState('')
  const [mapFailed,setMapFailed]=useState(false),key=mapsApiKey(),showMap=!!key&&!mapFailed
  const latitude=coordinate(lat,90),longitude=coordinate(lng,180),center=latitude!==null&&longitude!==null?{latitude,longitude}:null
  const radiusValue=/^\d+$/.test(radius.trim())?Number(radius):Number.NaN
  const dirty=enabled!==!!saved||enabled&&(label!==saved?.label||radiusValue!==saved?.radiusMeters||latitude!==saved?.latitude||longitude!==saved?.longitude)
  const form=useRef<HTMLFormElement>(null),mapNode=useRef<HTMLDivElement>(null)
  const [leave,setLeave]=useState<(()=>void)|null>(null)
  useUnsavedGuard(dirty,proceed=>setLeave(()=>proceed))
  function reset(){setEnabled(!!saved);setLabel(saved?.label??'');setRadius(String(saved?.radiusMeters??DEFAULT_RADIUS));setLat(saved?String(saved.latitude):'');setLng(saved?String(saved.longitude):'');setProblem(null);setLocateError('')}
  function moveTo(point:Point){setLat(String(round(point.latitude)));setLng(String(round(point.longitude)));setProblem(p=>p&&['center','latitude','longitude'].includes(p.field)?null:p)}
  async function useMyLocation(){setLocating(true);setLocateError('');try{moveTo(await currentLocation())}catch(e){setLocateError(e instanceof LocationError?e.message:'Your location couldn’t be determined.')}finally{setLocating(false)}}
  function save(area:CheckInArea|null){void run(JSON.stringify({checkInArea:area}),(c,requestId)=>c.saveSettings({name:settings.name,reservationDays:settings.reservationDays,version:settings.version,checkInArea:area,requestId}))}
  function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();if(busy)return
    if(!enabled){save(null);return}
    // Problems are reported in the order the fields appear: the map (or coordinates) first.
    const found=showMap&&!center?{field:'center' as const,message:'Search for an address, click the map or use your current location to place the area.'}:firstProblem<Field>(e.currentTarget,[
      ...(showMap?[]:[{field:'latitude' as const,fails:notCoordinate(90),message:'Enter a latitude from -90 to 90.'},{field:'longitude' as const,fails:notCoordinate(180),message:'Enter a longitude from -180 to 180.'}]),
      {field:'label',fails:isBlank,message:'Name the place members should be near, like Weimer Hall.'},
      {field:'radius',fails:notWholeNumber(MIN_RADIUS,MAX_RADIUS),message:`The radius must be a whole number from ${MIN_RADIUS} to ${MAX_RADIUS.toLocaleString('en-US')} meters.`},
    ])
    setProblem(found);if(found||!center){if(found?.field==='center')mapNode.current?.focus();return}
    save(normalizeCheckInArea({label,latitude:center.latitude,longitude:center.longitude,radiusMeters:radiusValue}))}
  const fieldError=(field:Field)=>problem?.field===field&&<FieldError id={`check-in-${field}-error`}>{problem.message}</FieldError>
  return <>{leave&&<ConfirmDialog title="Discard check-in area changes?" description="Your changes to where equipment can be checked out and returned haven’t been saved." confirmLabel="Discard changes" cancelLabel="Keep editing" onCancel={()=>setLeave(null)} onConfirm={()=>{const go=leave;setLeave(null);reset();go()}}/>}
  <form ref={form} className="administration-settings check-in-form" noValidate onSubmit={submit} onReset={e=>{e.preventDefault();reset()}}>
    <label className="check-in-toggle"><input type="checkbox" checked={enabled} disabled={busy} onChange={e=>{setEnabled(e.target.checked);setProblem(null)}}/><span><strong>Only allow check-out and return inside an area</strong><small className="administration-field-hint">Members share their location when they check equipment out or return it. With this off, handoffs work anywhere and no one is asked for their location.</small></span></label>
    {enabled&&<>
      {showMap
        ?<AreaMap apiKey={key!} center={center} radius={radiusValue} mapNode={mapNode} invalid={problem?.field==='center'} onCenter={moveTo} onRadius={r=>setRadius(String(r))} onPlace={name=>{if(name&&!label.trim())setLabel(name.slice(0,80))}} onFail={()=>setMapFailed(true)}/>
        :<>
          {key&&<p className="administration-hint check-in-wide" role="status">The map couldn’t load. Enter the area’s coordinates instead.</p>}
          <div className="administration-field"><label>Latitude<input name="latitude" inputMode="decimal" value={lat} placeholder="29.6478" onChange={e=>{setLat(e.target.value);setProblem(null)}} {...invalidProps(problem,'latitude','check-in')}/></label>{fieldError('latitude')}</div>
          <div className="administration-field"><label>Longitude<input name="longitude" inputMode="decimal" value={lng} placeholder="-82.3473" onChange={e=>{setLng(e.target.value);setProblem(null)}} {...invalidProps(problem,'longitude','check-in')}/></label>{fieldError('longitude')}</div>
        </>}
      {fieldError('center')}
      <div className="check-in-tools check-in-wide"><button type="button" className="administration-secondary" disabled={busy||locating} onClick={useMyLocation}>{locating?'Finding your location…':'Use my current location'}</button>{showMap&&center&&<small className="administration-field-hint">Center {center.latitude.toFixed(5)}, {center.longitude.toFixed(5)}</small>}</div>
      {locateError&&<p role="alert" className="check-in-wide">{locateError}</p>}
      <div className="administration-field"><label>Place name<input name="label" maxLength={80} value={label} placeholder="Weimer Hall" onChange={e=>{setLabel(e.target.value);setProblem(null)}} {...invalidProps(problem,'label','check-in')}/><small className="administration-field-hint">Members see it in messages, like “within 500 m of Weimer Hall.”</small></label>{fieldError('label')}</div>
      <div className="administration-field"><label>Radius<span className="administration-days"><input name="radius" type="number" inputMode="numeric" min={MIN_RADIUS} max={MAX_RADIUS} step={10} value={radius} onChange={e=>{setRadius(e.target.value);setProblem(null)}} {...invalidProps(problem,'radius','check-in')}/><span aria-hidden="true">meters</span></span><small className="administration-field-hint">{Number.isFinite(radiusValue)&&radiusValue>=1000?`About ${formatDistance(radiusValue)}. `:''}Leave room for phone GPS, which can be off by 100 m or more indoors.</small></label>{fieldError('radius')}</div>
    </>}
    <div className="administration-form-footer">
      {dirty&&<span className="administration-dirty">Unsaved changes</span>}
      <button type="reset" className="administration-secondary" disabled={busy||!dirty}>Discard</button>
      <button type="submit" className="ws-button-primary" disabled={busy||!dirty}>Save check-in area</button>
    </div>
  </form></>
}

let mapsConfigured=false
/** Loads Google Maps once per page. Address search is optional: the map still works if the Places API is off. */
async function loadMaps(key:string){
  if(!mapsConfigured){setOptions({key,v:'weekly'});mapsConfigured=true}
  const {Map,Circle}=await importLibrary('maps')
  const places=await importLibrary('places').catch(()=>null)
  return {Map,Circle,PlaceAutocompleteElement:places?.PlaceAutocompleteElement??null}
}
const brand='#5302d8',unitedStates={lat:39.5,lng:-98.35}
type AreaMapProps={apiKey:string;center:Point|null;radius:number;mapNode:RefObject<HTMLDivElement>;invalid:boolean;onCenter:(point:Point)=>void;onRadius:(meters:number)=>void;onPlace:(name:string|null)=>void;onFail:()=>void}
/** A map with one editable circle: click the map or pick an address to move it, drag its center or edge to adjust it. */
function AreaMap({apiKey,center,radius,mapNode,invalid,onCenter,onRadius,onPlace,onFail}:AreaMapProps){
  const searchNode=useRef<HTMLDivElement>(null),circle=useRef<google.maps.Circle|null>(null),map=useRef<google.maps.Map|null>(null)
  const latest=useRef({onCenter,onRadius,onPlace,onFail,center,radius});latest.current={onCenter,onRadius,onPlace,onFail,center,radius}
  const [loaded,setLoaded]=useState(false),[searchable,setSearchable]=useState(true),[searchFailed,setSearchFailed]=useState(false)
  useEffect(()=>{
    let cancelled=false,search:HTMLElement|null=null;const listeners:google.maps.MapsEventListener[]=[]
    const failed=()=>{if(!cancelled)latest.current.onFail()}
    // Google calls this when the key is refused (wrong referrer, API not enabled, billing off).
    const previous=window.gm_authFailure;window.gm_authFailure=failed
    loadMaps(apiKey).then(({Map,Circle,PlaceAutocompleteElement})=>{
      if(cancelled||!mapNode.current)return
      const start=latest.current.center,radius=Number.isFinite(latest.current.radius)?latest.current.radius:DEFAULT_RADIUS
      const m=new Map(mapNode.current,{center:start?{lat:start.latitude,lng:start.longitude}:unitedStates,zoom:start?15:4,clickableIcons:false,streetViewControl:false,mapTypeControl:false,fullscreenControl:false})
      const c=new Circle({map:m,center:start?{lat:start.latitude,lng:start.longitude}:unitedStates,radius,visible:!!start,editable:true,draggable:true,strokeColor:brand,strokeWeight:2,fillColor:brand,fillOpacity:.12})
      map.current=m;circle.current=c
      const bounds=c.getBounds();if(start&&bounds)m.fitBounds(bounds)
      listeners.push(
        c.addListener('center_changed',()=>{const p=c.getCenter();if(p&&c.getVisible())latest.current.onCenter({latitude:p.lat(),longitude:p.lng()})}),
        c.addListener('radius_changed',()=>{const r=Math.round(c.getRadius()),clamped=Math.min(MAX_RADIUS,Math.max(MIN_RADIUS,r));if(clamped!==c.getRadius())c.setRadius(clamped);latest.current.onRadius(clamped)}),
        m.addListener('click',(e:google.maps.MapMouseEvent)=>{if(!e.latLng)return;c.setVisible(true);c.setCenter(e.latLng)}),
      )
      if(PlaceAutocompleteElement&&searchNode.current){
        const element=new PlaceAutocompleteElement({});element.setAttribute('aria-label','Search for an address or place');search=element;searchNode.current.append(element)
        // A refused search (Places API off for this key, quota, network) hides the box rather than failing silently.
        const searchFailed=()=>{if(cancelled)return;element.remove();setSearchable(false);setSearchFailed(true)}
        element.addEventListener('gmp-error',searchFailed)
        element.addEventListener('gmp-select',async event=>{
          const place=(event as google.maps.places.PlacePredictionSelectEvent).placePrediction.toPlace()
          try{await place.fetchFields({fields:['location','displayName']})}catch{searchFailed();return}
          if(cancelled||!place.location)return
          c.setVisible(true);c.setCenter(place.location);const b=c.getBounds();if(b)m.fitBounds(b)
          latest.current.onPlace(place.displayName??null)
        })
      }else setSearchable(false)
      setLoaded(true)
    }).catch(failed)
    return()=>{cancelled=true;window.gm_authFailure=previous;for(const l of listeners)l.remove();search?.remove();circle.current?.setMap(null);circle.current=null;map.current=null}
  },[apiKey,mapNode])
  // Typed or located changes move the circle; changes that came from the circle already match it.
  useEffect(()=>{const c=circle.current;if(!c||!center)return;const p=c.getCenter();if(!c.getVisible()||!p||Math.abs(p.lat()-center.latitude)>1e-6||Math.abs(p.lng()-center.longitude)>1e-6){c.setVisible(true);c.setCenter({lat:center.latitude,lng:center.longitude});map.current?.panTo({lat:center.latitude,lng:center.longitude})}},[center])
  useEffect(()=>{const c=circle.current;if(c&&Number.isInteger(radius)&&radius>=MIN_RADIUS&&radius<=MAX_RADIUS&&Math.round(c.getRadius())!==radius)c.setRadius(radius)},[radius])
  return <div className="check-in-map-area check-in-wide">
    {searchable&&<div ref={searchNode} className="check-in-search"/>}
    {/* Google Maps owns everything inside the map node, so React renders nothing there; the loading note sits beside it. */}
    <div className="check-in-map-frame">
      <div ref={mapNode} className="check-in-map" tabIndex={-1} role="application" aria-label="Check-in area map. Click to move the center, or drag the circle’s edge to resize it." aria-invalid={invalid||undefined} aria-describedby={invalid?'check-in-center-error':undefined}/>
      {!loaded&&<span className="check-in-map-loading administration-field-hint" role="status">Loading map…</span>}
    </div>
    {searchFailed&&<p className="administration-hint" role="status">Address search isn’t available right now. Click the map or use your current location instead.</p>}
    <small className="administration-field-hint">{searchable?'Search for a place or click the map to set the center. ':'Click the map to set the center. '}Drag the circle’s center or edge to adjust it.</small>
  </div>
}

declare global{interface Window{gm_authFailure?:()=>void}}
