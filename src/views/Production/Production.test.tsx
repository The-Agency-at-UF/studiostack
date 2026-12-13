import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Production from './Production'
import {emptyBrief} from '../../types/production'
import {invalidateCache,setCached} from '../../api/cache'
import { AppSessionProvider } from '../../context/AppSessionContext'
vi.mock('next/dynamic',()=>({default:()=>()=> <p>Calendar surface</p>}))
vi.mock('../../auth/cognito',()=>({authConfiguration:()=>({apiUrl:'https://api.example.org'})}))
function renderPreview() { return render(<AppSessionProvider value={{email:'demo@example.org',isAdmin:true,setEmail:vi.fn(),setIsAdmin:vi.fn(),mode:'preview'}}><Production /></AppSessionProvider>) }
beforeEach(()=>{localStorage.clear();window.history.replaceState(null,'','/production/');vi.restoreAllMocks()})
afterEach(()=>{cleanup();vi.useRealTimers();vi.unstubAllGlobals()})
describe('production workspace',()=>{
  it('keeps cached production usable while a return visit refresh is pending',async()=>{
    setCached('production:cache-org',{briefs:[],clients:[],deliveries:[],access:{userId:'member',canReview:false,canAdminister:false,isExecutive:false}})
    vi.stubGlobal('fetch',vi.fn(()=>new Promise(()=>{})))
    render(<AppSessionProvider value={{email:'member@example.org',isAdmin:false,setEmail:vi.fn(),setIsAdmin:vi.fn(),mode:'authenticated',getAccessToken:async()=> 'token',organizations:[{id:'cache-org',name:'Agency',slug:'agency',role:'member'}]}}><Production /></AppSessionProvider>)
    expect(screen.queryByText('Loading production workspace…')).not.toBeInTheDocument()
    expect(screen.getByRole('heading',{name:'Start with a brief'})).toBeInTheDocument()
    expect(screen.queryByRole('button',{name:'Production calendar'})).not.toBeInTheDocument()
  })
  it('opens the production calendar on its own page without workspace tabs',async()=>{
    setCached('production:cache-org',{briefs:[],clients:[],deliveries:[],access:{userId:'member',canReview:false,canAdminister:false,isExecutive:false}})
    vi.stubGlobal('fetch',vi.fn(()=>new Promise(()=>{})))
    render(<AppSessionProvider value={{email:'member@example.org',isAdmin:false,setEmail:vi.fn(),setIsAdmin:vi.fn(),mode:'authenticated',getAccessToken:async()=> 'token',organizations:[{id:'cache-org',name:'Agency',slug:'agency',role:'member'}]}}><Production view="calendar" /></AppSessionProvider>)
    expect(screen.getByRole('heading',{level:1,name:'Production calendar'})).toBeInTheDocument()
    expect(screen.getByText('Calendar surface')).toBeInTheDocument()
    expect(screen.getByRole('link',{name:'View briefs'})).toHaveAttribute('href',expect.stringMatching(/^\/production\/?$/))
    expect(screen.getByRole('button',{name:'New brief'})).toBeInTheDocument()
    expect(screen.queryByRole('tab',{name:'Briefs'})).not.toBeInTheDocument()
  })
  it('finishes loading once with production caching enabled and keeps tabs usable',async()=>{
    invalidateCache()
    let accessCalls=0
    const fetcher=vi.fn((url:string)=>{
      if(url.endsWith('/access')){accessCalls++;if(accessCalls>1)return new Promise<Response>(()=>{});return Promise.resolve(new Response(JSON.stringify({userId:'member',canReview:false,canAdminister:false,isExecutive:false}))) }
      return Promise.resolve(new Response(JSON.stringify({items:[],nextCursor:null})))
    })
    vi.stubGlobal('fetch',fetcher)
    const view=render(<AppSessionProvider value={{email:'member@example.org',isAdmin:false,setEmail:vi.fn(),setIsAdmin:vi.fn(),mode:'authenticated',getAccessToken:async()=> 'token',organizations:[{id:'cache-org',name:'Agency',slug:'agency',role:'member'}]}}><Production /></AppSessionProvider>)
    try{await waitFor(()=>expect(screen.queryByText('Loading production workspace…')).not.toBeInTheDocument());await act(async()=>{await new Promise(resolve=>setTimeout(resolve,30))});expect(accessCalls).toBe(1);await userEvent.setup().click(screen.getByRole('tab',{name:'Client accounts'}));expect(accessCalls).toBe(1)}finally{view.unmount();invalidateCache()}
  })

  it('supports a complete edit-only draft and submission with conditional fields',async()=>{
    const user=userEvent.setup();renderPreview();await screen.findByRole('button',{name:'Campus stories'})
    await user.click(screen.getByRole('button',{name:/New brief/}));await screen.findByRole('heading',{name:'New production brief'})
    const step=(name:string)=>user.click(within(screen.getByRole('navigation',{name:'Brief steps'})).getByRole('button',{name:new RegExp(name)}))
    expect(screen.getByLabelText(/^Project name( \*)?$/)).not.toHaveAttribute('aria-invalid')
    await user.click(screen.getByRole('button',{name:'Next: Project overview'}));expect(screen.getByLabelText(/^Project summary( \*)?$/)).not.toHaveAttribute('aria-invalid')
    await step('Review & submit');expect(screen.getByText('Still needed · 10')).toBeInTheDocument()
    await user.click(screen.getByRole('button',{name:'Submit for review'}));expect(screen.getByRole('alert')).toHaveTextContent('Fix all 10 items still needed before submitting.');expect(screen.queryByText('In review',{selector:'.production-status'})).not.toBeInTheDocument()
    await step('Basics');expect(screen.getByLabelText(/^Project name( \*)?$/)).toHaveAttribute('aria-invalid','true');expect(screen.getByText('Add a project name.')).toBeInTheDocument()
    await user.type(screen.getByLabelText(/^Project name( \*)?$/),'Editing request');expect(screen.getByLabelText(/^Project name( \*)?$/)).not.toHaveAttribute('aria-invalid');await user.type(screen.getByLabelText(/^Client( \*)?$/),'Example client');await user.type(screen.getByLabelText(/^Account \/ project managers( \*)?$/),'Alex')
    await user.type(screen.getByLabelText(/^Target delivery date( \*)?$/),'2026-12-20');await user.click(screen.getByLabelText(/Video Editing/))
    expect(within(screen.getByRole('navigation',{name:'Brief steps'})).queryByRole('button',{name:/On-site production/})).not.toBeInTheDocument()
    await user.click(screen.getByRole('button',{name:'Next: Project overview'}));expect(document.activeElement).toHaveAttribute('id','brief-step-title');expect(document.activeElement).toHaveTextContent('Project overview')
    for(const [label,value] of [['Project summary *','Edit an existing interview.'],['Primary objective *','Introduce the client.'],['Target audience *','Students'],['Where will the content appear? *','YouTube']]) await user.type(screen.getByLabelText(label),value)
    await step('Deliverables');await user.type(screen.getByLabelText(/^Deliverables and quantity( \*)?$/),'One video.')
    await step('Post-production');await user.type(screen.getByLabelText(/^Editing style \/ direction( \*)?$/),'Conversational pacing.')
    await user.click(screen.getByRole('button',{name:'Save draft'}));expect(await screen.findByText('All changes saved')).toHaveClass('production-saved-pulse')
    await step('Review & submit');expect(screen.getByText('Required details are complete.')).toBeInTheDocument()
    await user.click(screen.getByRole('button',{name:'Submit for review'}));await waitFor(()=>expect(screen.queryByRole('button',{name:'Submit for review'})).not.toBeInTheDocument())
    expect(await screen.findByText('Brief submitted for review.',{selector:'.ws-toast p'})).toBeInTheDocument()
    expect(screen.getByText('In review',{selector:'.production-status'})).toBeInTheDocument();expect(screen.getByRole('button',{name:/View revision/})).toBeInTheDocument()
  })
  it('puts search first and filters briefs by the person who requested them',async()=>{
    const brief=(id:string,ownerId:string,ownerName:string,projectName:string)=>({id,organizationId:'cache-org',ownerId,ownerName,status:'draft',version:1,submission:0,data:{...emptyBrief(),projectName},shootStartsAt:null,shootEndsAt:null,createdAt:'2026-11-01T00:00:00Z',updatedAt:'2026-11-01T00:00:00Z',events:[],attachments:[]})
    setCached('production:cache-org',{briefs:[brief('a','u1','Andrew Chung','Spring launch'),brief('b','u2','Roger','Fall recap')],clients:[],deliveries:[],access:{userId:'u1',canReview:false,canAdminister:false,isExecutive:false}})
    vi.stubGlobal('fetch',vi.fn(()=>new Promise(()=>{})))
    render(<AppSessionProvider value={{email:'member@example.org',isAdmin:false,setEmail:vi.fn(),setIsAdmin:vi.fn(),mode:'authenticated',getAccessToken:async()=> 'token',organizations:[{id:'cache-org',name:'Agency',slug:'agency',role:'member'}]}}><Production /></AppSessionProvider>)
    const toolbar=document.querySelector('.production-toolbar')!
    expect(toolbar.firstElementChild).toContainElement(screen.getByRole('searchbox'))
    expect(screen.getByRole('button',{name:'Fall recap'})).toBeInTheDocument()
    const user=userEvent.setup()
    await user.click(screen.getByRole('button',{name:/Requested by/}))
    await user.type(screen.getByRole('combobox',{name:'Search requested by'}),'andr')
    expect(screen.queryByRole('option',{name:'Roger'})).not.toBeInTheDocument()
    await user.click(screen.getByRole('option',{name:'Andrew Chung'}))
    expect(screen.getByRole('button',{name:/Requested by/})).toHaveTextContent('Andrew Chung')
    expect(screen.getByRole('button',{name:'Spring launch'})).toBeInTheDocument()
    expect(screen.queryByRole('button',{name:'Fall recap'})).not.toBeInTheDocument()
    expect(screen.getByText(/1 brief · Filters applied/)).toBeInTheDocument()
  })
  it('lets the author delete a never-submitted draft from the brief list',async()=>{
    const user=userEvent.setup();renderPreview();await screen.findByRole('button',{name:'Campus stories'})
    expect(screen.queryByRole('button',{name:'Delete Campus stories'})).not.toBeInTheDocument()
    await user.click(screen.getByRole('button',{name:/New brief/}));await screen.findByRole('heading',{name:'New production brief'})
    await user.click(screen.getByRole('button',{name:/Back to briefs/}))
    await user.click(await screen.findByRole('button',{name:'Delete untitled brief'}))
    expect(screen.getByRole('dialog', {name:'Delete this brief?'})).toBeInTheDocument()
    expect(screen.getByRole('button', {name:'Cancel'})).toHaveFocus()
    await user.click(screen.getByRole('button', {name:'Cancel'}))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button',{name:'Delete untitled brief'}))
    await user.click(screen.getByRole('button',{name:'Delete brief'}))
    await screen.findByText('Brief deleted.')
    expect(screen.queryByRole('button',{name:'Delete untitled brief'})).not.toBeInTheDocument()
    expect(screen.getByRole('button',{name:'Campus stories'})).toBeInTheDocument()
  })
  it('lets configured Production leadership approve and confirms the proposed dates',async()=>{
    const user=userEvent.setup();renderPreview();await screen.findByRole('button',{name:'Campus stories'})
    await user.selectOptions(screen.getByRole('combobox',{name:/Preview as/}),'preview-reviewer');await screen.findByRole('tab',{name:'Decisions & delivery'})
    await user.click(screen.getByRole('button',{name:'Campus stories'}));await screen.findByRole('button',{name:'Approve & confirm dates'})
    expect(screen.getByRole('button',{name:'Deny brief'})).toBeDisabled()
    await user.click(screen.getByRole('button',{name:'Approve & confirm dates'}))
    const approve=await screen.findByRole('dialog',{name:'Approve and confirm the shoot?'})
    expect(approve).toHaveAccessibleDescription(/Campus stories Confirmed shoot: .+ The author and Executive Leadership Team are emailed\./)
    await user.click(within(approve).getByRole('button',{name:'Approve & confirm dates'}));await screen.findByText(/^Confirmed shoot:/,{selector:'.production-review p'})
    expect(screen.getByText('Brief approved. Shoot dates are confirmed.',{selector:'.ws-toast p'})).toBeInTheDocument()
    expect(screen.getByText('Approved',{selector:'.production-status'})).toBeInTheDocument()
    await user.click(screen.getByRole('tab',{name:'Decisions & delivery'}));await screen.findByRole('heading',{name:'Executive Leadership Team decisions'})
    expect(await screen.findByText('No email delivery was queued for this decision.')).toBeInTheDocument()
  })
  it('asks in a themed dialog before denying a brief',async()=>{
    const user=userEvent.setup();renderPreview();await screen.findByRole('button',{name:'Campus stories'})
    await user.selectOptions(screen.getByRole('combobox',{name:/Preview as/}),'preview-reviewer');await screen.findByRole('tab',{name:'Decisions & delivery'})
    await user.click(screen.getByRole('button',{name:'Campus stories'}));await screen.findByRole('button',{name:'Deny brief'})
    await user.type(screen.getByLabelText('Comment / decision reason'),'Out of scope this term')
    await user.click(screen.getByRole('button',{name:'Deny brief'}))
    await user.click(within(await screen.findByRole('dialog',{name:'Deny this brief?'})).getByRole('button',{name:'Keep reviewing'}))
    await waitFor(()=>expect(screen.queryByRole('dialog')).not.toBeInTheDocument());expect(screen.queryByText('Denied',{selector:'.production-status'})).not.toBeInTheDocument()
    await user.click(screen.getByRole('button',{name:'Deny brief'}))
    await user.click(within(await screen.findByRole('dialog',{name:'Deny this brief?'})).getByRole('button',{name:'Deny brief'}))
    expect(await screen.findByText('Denied',{selector:'.production-status'})).toBeInTheDocument()
  })
  it('exposes access settings only to administrators and persists reviewer selection',async()=>{
    const user=userEvent.setup();renderPreview();await screen.findByRole('button',{name:'Campus stories'})
    expect(screen.queryByRole('tab',{name:'Access & notifications'})).not.toBeInTheDocument()
    await user.selectOptions(screen.getByRole('combobox',{name:/Preview as/}),'preview-admin');await user.click(await screen.findByRole('tab',{name:'Access & notifications'}))
    const reviewer=await screen.findByRole('checkbox',{name:'Production Lead: Alex · Client Services'});await user.click(reviewer)
    await user.click(screen.getByRole('button',{name:'Save settings'}));expect(await screen.findByText('Production access and notification settings saved.')).toBeInTheDocument();expect(screen.getByText('All changes saved',{selector:'.production-settings-savebar span'})).toHaveClass('production-saved-pulse')
    await user.selectOptions(screen.getByRole('combobox',{name:/Preview as/}),'preview-author');await screen.findByRole('tab',{name:'Decisions & delivery'})
    expect(screen.queryByRole('tab',{name:'Access & notifications'})).not.toBeInTheDocument()
  })
  it('never substitutes preview records when an authenticated service request fails',async()=>{
    vi.useFakeTimers()
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response('{}',{status:503})))
    render(<AppSessionProvider value={{email:'member@example.org',isAdmin:false,setEmail:vi.fn(),setIsAdmin:vi.fn(),mode:'authenticated',getAccessToken:async()=> 'token',organizations:[{id:'11111111-1111-4111-8111-111111111111',name:'Real org',slug:'real',role:'member'}]}}><Production /></AppSessionProvider>)
    await act(async()=>{await vi.advanceTimersByTimeAsync(7100)})
    expect(screen.getByText(/StudioStack is temporarily unavailable/)).toHaveAttribute('role','alert')
    expect(screen.queryByRole('button',{name:'Campus stories'})).not.toBeInTheDocument()
    expect(screen.queryByText(/Local preview/)).not.toBeInTheDocument()
  })
})

it('protects unsaved brief edits during app navigation while permitting step changes',async()=>{
  const user=userEvent.setup();renderPreview();await screen.findByRole('button',{name:'Campus stories'});
  await user.click(screen.getByRole('button',{name:'New brief'}));await screen.findByRole('heading',{name:'New production brief'});
  await user.type(screen.getByLabelText(/^Project name( \*)?$/),'Unfinished production');
  const confirm=vi.fn(()=>false);vi.stubGlobal('confirm',confirm);
  const steps=within(screen.getByRole('navigation',{name:'Brief steps'}));await user.click(steps.getByRole('button',{name:/Project overview/}));await user.click(steps.getByRole('button',{name:/Basics/}));expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  const destination=document.createElement('a');destination.href='/inventory/';document.body.append(destination);
  try{
    const event=new MouseEvent('click',{bubbles:true,cancelable:true,button:0});expect(destination.dispatchEvent(event)).toBe(false)
    const dialog=await screen.findByRole('dialog',{name:'Discard unsaved changes?'});expect(confirm).not.toHaveBeenCalled()
    await user.click(within(dialog).getByRole('button',{name:'Keep editing'}));await waitFor(()=>expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByLabelText(/^Project name( \*)?$/)).toHaveValue('Unfinished production')
    await user.click(screen.getByRole('button',{name:/Back to briefs/}));await user.click(within(await screen.findByRole('dialog',{name:'Discard unsaved changes?'})).getByRole('button',{name:'Discard changes'}))
    await waitFor(()=>expect(screen.queryByRole('heading',{name:'New production brief'})).not.toBeInTheDocument())
  }finally{destination.remove()}
})
