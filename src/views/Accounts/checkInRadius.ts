import {checkInRadiusLimits} from '../../types/campus'

const {min:MIN_RADIUS,max:MAX_RADIUS}=checkInRadiusLimits
/* The slider is logarithmic so the first few hundred meters, where most areas sit, get most of its length. */
export const SLIDER_STEPS=1000
const SPAN=Math.log(MAX_RADIUS/MIN_RADIUS)
function niceRadius(meters:number){const step=meters<200?5:meters<1000?10:meters<5000?50:100;return Math.min(MAX_RADIUS,Math.max(MIN_RADIUS,Math.round(meters/step)*step))}
export const sliderMeters=(position:number)=>niceRadius(MIN_RADIUS*Math.exp(SPAN*position/SLIDER_STEPS))
export const sliderPosition=(meters:number)=>Math.round(SLIDER_STEPS*Math.log(Math.min(MAX_RADIUS,Math.max(MIN_RADIUS,meters))/MIN_RADIUS)/SPAN)
