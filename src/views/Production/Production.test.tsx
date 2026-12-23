import {useState} from 'react'
import {createPreviewProductionClient} from '../../production/preview'
import PreviewControls from '../../components/PreviewControls'
import { fireEvent, act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Production from './Production'
import { dateLabel, localToday } from '../../format'
import {emptyBrief} from '../../types/production'
import {invalidateCache,setCached} from '../../api/cache'
import { AppSessionProvider } from '../../context/AppSessionContext'
// Form tests type dates; the calendar itself is covered by DateField.test.tsx.
vi.mock('../../components/workspace/DateField',()=>import('../../test-utils/plainDateField'))
vi.mock('next/dynamic',()=>({default:()=>()=> <p>Calendar surface</p>}))
vi.mock('../../auth/cognito',()=>({authConfiguration:()=>({apiUrl:'https://api.example.org'})}))
function PreviewHarness(){const [person,setPerson]=useState('preview-author');return <AppSessionProvider value={{email:'demo@example.org',isAdmin:person==='preview-admin',setEmail:vi.fn(),setIsAdmin:vi.fn(),mode:'preview',previewPersonId:person,setPreviewPersonId:setPerson}}><PreviewControls/><Production key={person}/></AppSessionProvider>}
function renderPreview(){return render(<PreviewHarness/>)}
beforeEach(()=>{localStorage.clear();window.history.replaceState(null,'','/production/');vi.restoreAllMocks()})
afterEach(()=>{cleanup();vi.useRealTimers();vi.unstubAllGlobals()})
describe('production workspace',()=>{
  it('shows the compact readiness notice only on flagged review rows',async()=>{
    const user=userEvent.setup()
    renderPreview()
    await screen.findByRole('button',{name:'Campus stories'})
    await user.selectOptions(screen.getByRole('combobox',{name:/Preview account/}),'preview-reviewer')
    await user.click(await screen.findByRole('tab',{name:'Brief review queue'}))
    const row=await screen.findByRole('row',{name:/Example: shoot readiness check/})
    const flag=within(row).getByRole('note')
    expect(flag).toHaveClass('ws-notice-compact','ws-notice-warning')
    expect(flag).toHaveTextContent('Readiness needs attention')
    expect(within(screen.getByRole('row',{name:/Campus stories/})).queryByRole('note')).toBeNull()
  })
  it('clears the brief and step when closing a direct link',async()=>{
    window.history.replaceState(null,'','/production/?brief=preview-brief&step=summary')
    renderPreview()
    await userEvent.click(await screen.findByRole('button',{name:/Back to briefs/}))
    await screen.findByRole('button',{name:'Campus stories'})
    expect(window.location.search).toBe('')
  })
  it('protects a review reason on unload and browser Back until discarded',async()=>{
    const user=userEvent.setup()
    renderPreview()
    await screen.findByRole('button',{name:'Campus stories'})
    await user.selectOptions(screen.getByRole('combobox',{name:/Preview account/}),'preview-reviewer')
    await screen.findByRole('tab',{name:'Decisions & delivery'})
    await user.click(screen.getByRole('button',{name:'Campus stories'}))
    await user.click(await screen.findByRole('button',{name:'Review & decide'}))
    await user.type(screen.getByLabelText('Comment / decision reason'),'Please check the date')
    expect(window.dispatchEvent(new Event('beforeunload',{cancelable:true}))).toBe(false)
    const back=()=>{
      window.history.replaceState(null,'','/production/')
      fireEvent(window,new PopStateEvent('popstate'))
    }
    back()
    await user.click(await screen.findByRole('button',{name:'Keep editing'}))
    expect(screen.getByLabelText('Comment / decision reason')).toHaveValue('Please check the date')
    expect(window.location.search).toContain('brief=preview-brief')
    back()
    await user.click(await screen.findByRole('button',{name:'Discard changes'}))
    await screen.findByRole('button',{name:'Campus stories'})
    expect(window.dispatchEvent(new Event('beforeunload',{cancelable:true}))).toBe(true)
  })
  it('LOGIC-016: a delayed deep link cannot replace a draft opened and edited from the cached list',async()=>{
    invalidateCache()
    window.history.replaceState(null,'','/production/?brief=first')
    const brief=(id:string,projectName:string)=>({id,organizationId:'cache-org',ownerId:'member',ownerName:'Member',status:'draft',version:1,submission:0,data:{...emptyBrief(),projectName},shootStartsAt:null,shootEndsAt:null,createdAt:'2026-11-01T00:00:00Z',updatedAt:'2026-11-01T00:00:00Z',events:[],attachments:[]})
    const first=brief('first','Linked draft'),second=brief('second','Chosen draft')
    const access={userId:'member',canCreateBrief:true,canReview:false,canAdminister:false,isExecutive:false}
    setCached('production:cache-org',{briefs:[first,second],clients:[],deliveries:[],access})
    let resolveFirst!: (response:Response)=>void
    const pending = new Promise<Response>(resolve=>{resolveFirst=resolve})
    const fetcher=vi.fn(async(url:string)=>{
      if(url.endsWith('/briefs/first'))return pending
      if(url.endsWith('/briefs/second'))return Response.json(second)
      if(url.endsWith('/access'))return Response.json(access)
      return Response.json({items:url.includes('/briefs?')?[first,second]:[],nextCursor:null})
    })
    vi.stubGlobal('fetch',fetcher)
    render(<AppSessionProvider value={{email:'member@example.org',isAdmin:false,setEmail:vi.fn(),setIsAdmin:vi.fn(),mode:'authenticated',getAccessToken:async()=> 'token',organizations:[{id:'cache-org',name:'Agency',slug:'agency',role:'client_services'}]}}><Production /></AppSessionProvider>)
    await waitFor(()=>expect(fetcher.mock.calls.some(([url])=>url.endsWith('/briefs/first'))).toBe(true))
    const user=userEvent.setup()
    await user.click(screen.getByRole('button',{name:'Chosen draft'}))
    const input=await screen.findByLabelText('Project name * (required)')
    await user.type(input,' with edits')
    await act(async()=>{resolveFirst(Response.json(first))})
    expect(screen.getByLabelText('Project name * (required)')).toHaveValue('Chosen draft with edits')
    invalidateCache()
  })
  it('keeps cached production usable while a return visit refresh is pending',async()=>{
    setCached('production:cache-org',{briefs:[],clients:[],deliveries:[],access:{userId:'member',canCreateBrief:true,canReview:false,canAdminister:false,isExecutive:false}})
    vi.stubGlobal('fetch',vi.fn(()=>new Promise(()=>{})))
    render(<AppSessionProvider value={{email:'member@example.org',isAdmin:false,setEmail:vi.fn(),setIsAdmin:vi.fn(),mode:'authenticated',getAccessToken:async()=> 'token',organizations:[{id:'cache-org',name:'Agency',slug:'agency',role:'client_services'}]}}><Production /></AppSessionProvider>)
    expect(screen.queryByText('Loading production workspace…')).not.toBeInTheDocument()
    expect(screen.getByRole('heading',{name:'Start with a brief'})).toBeInTheDocument()
    expect(screen.queryByRole('button',{name:'Production calendar'})).not.toBeInTheDocument()
  })
  it('opens the production calendar on its own page without workspace tabs',async()=>{
    setCached('production:cache-org',{briefs:[],clients:[],deliveries:[],access:{userId:'member',canCreateBrief:true,canReview:false,canAdminister:false,isExecutive:false}})
    vi.stubGlobal('fetch',vi.fn(()=>new Promise(()=>{})))
    render(<AppSessionProvider value={{email:'member@example.org',isAdmin:false,setEmail:vi.fn(),setIsAdmin:vi.fn(),mode:'authenticated',getAccessToken:async()=> 'token',organizations:[{id:'cache-org',name:'Agency',slug:'agency',role:'client_services'}]}}><Production view="calendar" /></AppSessionProvider>)
    expect(screen.getByRole('heading',{level:1,name:'Production calendar'})).toBeInTheDocument()
    expect(screen.getByText('Calendar surface')).toBeInTheDocument()
    expect(screen.getByRole('link',{name:'View briefs'})).toHaveAttribute('href',expect.stringMatching(/^\/production\/?$/))
    expect(screen.getByRole('button',{name:'Add shoot'})).toBeInTheDocument()
    expect(screen.queryByRole('tab',{name:'Briefs'})).not.toBeInTheDocument()
  })
  it('stops a repeated brief cursor and lets a member retry without fetching deliveries',async()=>{
    let pages=0
    const fetcher=vi.fn(async(url:string)=>{
      if(url.endsWith('/access'))return Response.json({userId:'member',canCreateBrief:true,canReview:false,canAdminister:false,isExecutive:false})
      if(url.includes('/briefs?') && ++pages<=2)return Response.json({items:[],nextCursor:'same'})
      return Response.json({items:[],nextCursor:null})
    })
    vi.stubGlobal('fetch',fetcher)
    render(<AppSessionProvider value={{email:'member@example.org',isAdmin:false,setEmail:vi.fn(),setIsAdmin:vi.fn(),mode:'authenticated',getAccessToken:async()=> 'token',organizations:[{id:'paging-org',name:'Agency',slug:'agency',role:'client_services'}]}}><Production /></AppSessionProvider>)
    expect(await screen.findByText('Briefs couldn’t load.')).toBeVisible()
    expect(pages).toBe(2)
    await userEvent.click(screen.getByRole('button',{name:'Retry'}))
    expect(await screen.findByRole('heading',{name:'Start with a brief'})).toBeVisible()
    expect(pages).toBe(3)
    expect(fetcher.mock.calls.some(([url])=>url.includes('/deliveries?'))).toBe(false)
  })
  it('finishes loading once with production caching enabled and keeps tabs usable',async()=>{
    invalidateCache()
    let accessCalls=0
    const fetcher=vi.fn((url:string)=>{
      if(url.endsWith('/access')){accessCalls++;if(accessCalls>1)return new Promise<Response>(()=>{});return Promise.resolve(new Response(JSON.stringify({userId:'member',canCreateBrief:true,canReview:false,canAdminister:false,isExecutive:false}))) }
      return Promise.resolve(new Response(JSON.stringify({items:[],nextCursor:null})))
    })
    vi.stubGlobal('fetch',fetcher)
    const view=render(<AppSessionProvider value={{email:'member@example.org',isAdmin:false,setEmail:vi.fn(),setIsAdmin:vi.fn(),mode:'authenticated',getAccessToken:async()=> 'token',organizations:[{id:'cache-org',name:'Agency',slug:'agency',role:'client_services'}]}}><Production /></AppSessionProvider>)
    try{await waitFor(()=>expect(screen.queryByText('Loading production workspace…')).not.toBeInTheDocument());await act(async()=>{await new Promise(resolve=>setTimeout(resolve,30))});expect(accessCalls).toBe(1);await userEvent.setup().click(screen.getByRole('tab',{name:'Client accounts'}));expect(accessCalls).toBe(1)}finally{view.unmount();invalidateCache()}
  })

  // The brief shows its own field errors; a half-typed date must not raise the browser's bubble instead.
  it('checks the brief itself instead of with browser validation bubbles',async()=>{
    const user = userEvent.setup()
    renderPreview()
    await user.click(await screen.findByRole('button', { name: 'New brief' }))
    expect((await screen.findByLabelText('Project name * (required)')).closest('form')).toHaveAttribute('novalidate')
  })

  it('opens a print preview from the brief toolbar and preserves unsaved edits',async()=>{
    const user = userEvent.setup()
    const print = vi.fn()
    vi.stubGlobal('print', print)
    renderPreview()
    await user.click(await screen.findByRole('button', { name: 'New brief' }))
    const projectName = await screen.findByLabelText('Project name * (required)')
    await user.type(projectName, 'Unsaved print title')

    const back = screen.getByRole('button', { name: /Back to briefs/ })
    const preview = screen.getByRole('button', { name: 'Print or save as PDF' })
    const remove = screen.getByRole('button', { name: 'Delete draft' })
    expect(back.nextElementSibling).toBe(preview)
    expect(remove.previousElementSibling).toHaveTextContent('Not submitted yet')
    expect(remove.parentElement?.querySelector('.production-status')).toHaveTextContent('Draft')

    await user.click(preview)
    expect(print).not.toHaveBeenCalled()
    expect(screen.getByRole('heading', { name: 'Unsaved print title' })).toBeInTheDocument()
    expect(projectName).not.toBeVisible()

    await user.click(screen.getByRole('button', { name: 'Close print preview' }))
    expect(projectName).toBeVisible()
    expect(projectName).toHaveValue('Unsaved print title')
  })
  it('supports a complete edit-only draft and submission with conditional fields',async()=>{
    const user=userEvent.setup();renderPreview();await screen.findByRole('button',{name:'Campus stories'})
    await user.click(screen.getByRole('button',{name:/New brief/}));await screen.findByRole('heading',{name:'New production brief'})
    const step=(name:string)=>user.click(within(screen.getByRole('navigation',{name:'Brief steps'})).getByRole('button',{name:new RegExp(name)}))
    expect(screen.getByLabelText('Project name * (required)')).not.toHaveAttribute('aria-invalid')
    await user.click(screen.getByRole('button',{name:'Next: Project overview'}));expect(screen.getByLabelText('Project summary * (required)')).not.toHaveAttribute('aria-invalid')
    await step('Review & submit');expect(screen.getByText('Still needed (10)')).toBeInTheDocument()
    await user.click(screen.getByRole('button',{name:'Submit for review'}));expect(screen.getByRole('alert')).toHaveTextContent('Fix all 10 items still needed before submitting.');expect(screen.queryByText('In review',{selector:'.production-status'})).not.toBeInTheDocument()
    await step('Basics');expect(screen.getByLabelText('Project name * (required)')).toHaveAttribute('aria-invalid','true');expect(screen.getByText('Add a project name.')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Project name * (required)'),'Editing request');expect(screen.getByLabelText('Project name * (required)')).not.toHaveAttribute('aria-invalid');await user.type(screen.getByLabelText('Client * (required)'),'Example client');await user.type(screen.getByLabelText('Account / project managers * (required)'),'Alex')
    await user.type(screen.getByLabelText('Target delivery date * (required)'),'2099-12-20');await user.click(screen.getByLabelText(/Video Editing/))
    expect(within(screen.getByRole('navigation',{name:'Brief steps'})).queryByRole('button',{name:/On-site production/})).not.toBeInTheDocument()
    await user.click(screen.getByRole('button',{name:'Next: Project overview'}));expect(document.activeElement).toHaveAttribute('id','brief-step-title');expect(document.activeElement).toHaveTextContent('Project overview')
    for(const [label,value] of [['Project summary * (required)','Edit an existing interview.'],['Primary objective * (required)','Introduce the client.'],['Target audience * (required)','Students'],['Where will the content appear? * (required)','YouTube']]) await user.type(screen.getByLabelText(label),value)
    await step('Deliverables');await user.type(screen.getByLabelText('Deliverables and quantity * (required)'),'One video.')
    await step('Post-production');await user.type(screen.getByLabelText('Editing style / direction * (required)'),'Conversational pacing.')
    await user.click(screen.getByRole('button',{name:'Save draft'}));expect(await screen.findByText('All changes saved')).toHaveClass('production-saved-pulse')
    await step('Review & submit');expect(screen.getByText('Required details are complete.')).toBeInTheDocument()
    await user.click(screen.getByRole('button',{name:'Submit for review'}));await waitFor(()=>expect(screen.queryByRole('button',{name:'Submit for review'})).not.toBeInTheDocument())
    expect(await screen.findByText('Brief submitted for review.',{selector:'.ws-toast p'})).toBeInTheDocument()
    expect(screen.getByText('In review',{selector:'.production-status'})).toBeInTheDocument();expect(screen.queryByRole('button',{name:/View revision/})).not.toBeInTheDocument()
  })
  it('puts search first and filters briefs by the person who requested them',async()=>{
    const brief=(id:string,ownerId:string,ownerName:string,projectName:string)=>({id,organizationId:'cache-org',ownerId,ownerName,status:'draft',version:1,submission:0,data:{...emptyBrief(),projectName},shootStartsAt:null,shootEndsAt:null,createdAt:'2026-11-01T00:00:00Z',updatedAt:'2026-11-01T00:00:00Z',events:[],attachments:[]})
    setCached('production:cache-org',{briefs:[brief('a','u1','Andrew Chung','Spring launch'),brief('b','u2','Roger','Fall recap')],clients:[],deliveries:[],access:{userId:'u1',canReview:false,canAdminister:false,isExecutive:false}})
    vi.stubGlobal('fetch',vi.fn(()=>new Promise(()=>{})))
    render(<AppSessionProvider value={{email:'member@example.org',isAdmin:false,setEmail:vi.fn(),setIsAdmin:vi.fn(),mode:'authenticated',getAccessToken:async()=> 'token',organizations:[{id:'cache-org',name:'Agency',slug:'agency',role:'client_services'}]}}><Production /></AppSessionProvider>)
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
    expect(screen.getByText(/1 brief \(Filters applied\)/)).toBeInTheDocument()
  })
  it('shows a past target date inline and reopens an untouched draft',async()=>{
    const user=userEvent.setup();renderPreview();await screen.findByRole('button',{name:'Campus stories'})
    await user.click(screen.getByRole('button',{name:'New brief'}))
    const input=await screen.findByLabelText('Target delivery date * (required)')
    const draftUrl=window.location.search
    fireEvent.change(input,{target:{value:'2020-01-01'}})
    expect(input).toHaveAttribute('aria-invalid','true')
    expect(screen.getByText('Target delivery date is in the past.')).toBeInTheDocument()
    fireEvent.change(input,{target:{value:''}})
    await user.click(screen.getByRole('button',{name:/Back to briefs/}))
    await user.click(within(await screen.findByRole('dialog',{name:'Discard unsaved changes?'})).getByRole('button',{name:'Discard changes'}))
    await user.click(screen.getByRole('button',{name:'New brief'}))
    await screen.findByLabelText('Target delivery date * (required)')
    expect(window.location.search).toBe(draftUrl)
  })
  it('lets admins inspect another author’s draft without edit or delete controls',async()=>{
    const author=createPreviewProductionClient('preview-author'), admin=createPreviewProductionClient('preview-admin')
    const brief=await author.create({...emptyBrief(),projectName:'Author draft'},crypto.randomUUID())
    await expect(admin.save(brief.id,emptyBrief(),brief.version,crypto.randomUUID())).rejects.toThrow('cannot be edited')
    await expect(admin.remove(brief.id,brief.version)).rejects.toThrow('Only the author')
    const user=userEvent.setup()
    renderPreview()
    await screen.findByRole('button',{name:'Author draft'})
    await user.selectOptions(screen.getByRole('combobox',{name:/Preview account/}),'preview-admin')
    await screen.findByRole('tab',{name:'Production roles'})
    expect(screen.queryByRole('button',{name:'Delete Author draft'})).not.toBeInTheDocument()
    await user.click(await screen.findByRole('button',{name:'Author draft'}))
    expect(await screen.findByDisplayValue('Author draft')).toBeDisabled()
    expect(screen.queryByRole('button',{name:/Save draft|Delete draft|Submit for review/})).not.toBeInTheDocument()
  })
  it('lets the author delete a never-submitted draft from the brief list',async()=>{
    const user=userEvent.setup();renderPreview();await screen.findByRole('button',{name:'Campus stories'})
    expect(screen.queryByRole('button',{name:'Delete Campus stories'})).not.toBeInTheDocument()
    await user.click(screen.getByRole('button',{name:/New brief/}));await screen.findByRole('heading',{name:'New production brief'})
    await user.click(screen.getByRole('button',{name:/Back to briefs/}))
    await user.click(await screen.findByRole('button',{name:'Delete untitled brief'}))
    expect(screen.getByRole('dialog', {name:'Delete this draft?'})).toBeInTheDocument()
    expect(screen.getByRole('button', {name:'Keep it'})).toHaveFocus()
    await user.click(screen.getByRole('button', {name:'Keep it'}))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button',{name:'Delete untitled brief'}))
    await user.click(screen.getByRole('button',{name:'Delete draft'}))
    await screen.findByText('Brief deleted.')
    expect(screen.queryByRole('button',{name:'Delete untitled brief'})).not.toBeInTheDocument()
    expect(screen.getByRole('button',{name:'Campus stories'})).toBeInTheDocument()
  })
  it('lets a reviewer reset and select several sections for a change request', async () => {
    const user = userEvent.setup()
    renderPreview()
    await screen.findByRole('button', { name: 'Campus stories' })
    await user.selectOptions(screen.getByRole('combobox', { name: /Preview account/ }), 'preview-reviewer')
    await screen.findByRole('tab', { name: 'Decisions & delivery' })
    await user.click(screen.getByRole('button', { name: 'Campus stories' }))
    await user.click(await screen.findByRole('button', { name: 'Review & decide' }))
    await user.click(screen.getByRole('button', { name: 'Request changes' }))
    await user.type(screen.getByLabelText('Comment / decision reason'), 'Update scope and dates')
    const picker = screen.getByRole('button', { name: /Brief sections, Whole brief/ })
    await user.click(picker)
    const options = within(screen.getByRole('group', { name: 'Brief sections' }))
    const whole = options.getByLabelText('Whole brief')
    const timeline = options.getByLabelText('Timeline')
    expect(whole).toBeChecked()
    await user.click(timeline)
    expect(whole).not.toBeChecked()
    await user.click(whole)
    expect(timeline).not.toBeChecked()
    await user.click(timeline)
    await user.click(options.getByText('Deliverables'))
    await user.keyboard('{Escape}')
    expect(picker).toHaveFocus()
    expect(picker).toHaveTextContent('Deliverables, Timeline')
    await user.click(screen.getByText('Request changes', { selector: 'button.production-primary' }))
    await waitFor(async () => expect((await createPreviewProductionClient('preview-reviewer').get('preview-brief')).events.at(-1)?.section).toBe('Deliverables, Timeline'))
  })
  it('asks in a themed dialog before denying a brief',async()=>{
    const user=userEvent.setup();renderPreview();await screen.findByRole('button',{name:'Campus stories'})
    await user.selectOptions(screen.getByRole('combobox',{name:/Preview account/}),'preview-reviewer');await screen.findByRole('tab',{name:'Decisions & delivery'})
    await user.click(screen.getByRole('button',{name:'Campus stories'}));await user.click(await screen.findByRole('button',{name:'Review & decide'}))
    await user.click(within(screen.getByRole('group',{name:'Decision'})).getByRole('button',{name:'Deny'}))
    expect(screen.getByRole('button',{name:'Deny brief'})).toBeDisabled()
    await user.click(screen.getByRole('button', { name: /Brief sections, Whole brief/ }))
    await user.click(screen.getByLabelText('Creative direction'))
    await user.click(screen.getByLabelText('Timeline'))
    await user.type(screen.getByLabelText('Comment / decision reason'),'Out of scope this term')
    await user.click(screen.getByRole('button',{name:'Deny brief'}))
    await user.click(within(await screen.findByRole('dialog',{name:'Deny this production request?'})).getByRole('button',{name:'Keep reviewing'}))
    await waitFor(()=>expect(screen.queryByRole('dialog',{name:'Deny this production request?'})).not.toBeInTheDocument());expect(screen.queryByText('Denied',{selector:'.production-status'})).not.toBeInTheDocument()
    await user.click(screen.getByRole('button',{name:'Deny brief'}))
    await user.click(within(await screen.findByRole('dialog',{name:'Deny this production request?'})).getByRole('button',{name:'Deny brief'}))
    expect(await screen.findByText('Denied',{selector:'.production-status'})).toBeInTheDocument()
    expect((await createPreviewProductionClient('preview-reviewer').get('preview-brief')).events.at(-1)?.section).toBe('Creative direction, Timeline')
  })
  it('filters review activity and opens the selected revision', async () => {
    const user = userEvent.setup()
    renderPreview()
    await screen.findByRole('button', { name: 'Campus stories' })
    await user.selectOptions(screen.getByRole('combobox', { name: /Preview account/ }), 'preview-reviewer')
    await screen.findByRole('tab', { name: 'Decisions & delivery' })
    await user.click(screen.getByRole('button', { name: 'Campus stories' }))
    await user.click(await screen.findByRole('button', { name: 'Review & decide' }))
    const panel = within(screen.getByRole('dialog', { name: 'Review & activity' }))
    await user.click(panel.getByRole('button', { name: 'Comments' }))
    expect(panel.getByText('No comments yet.')).toBeVisible()
    expect(panel.queryByRole('button', { name: /View revision/ })).toBeNull()
    await user.click(panel.getByRole('button', { name: 'Revisions' }))
    await user.click(panel.getByRole('button', { name: 'View revision 1' }))
    expect(await screen.findByText('Recorded revision 1')).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Close snapshot' }))
    expect(panel.getByRole('button', { name: 'Revisions' })).toHaveAttribute('aria-pressed', 'true')
  })
  it('selects inclusive shoot dates in the review calendar across months', async () => {
    const user = userEvent.setup()
    renderPreview()
    await screen.findByRole('button', { name: 'Campus stories' })
    await user.selectOptions(screen.getByRole('combobox', { name: /Preview account/ }), 'preview-reviewer')
    await screen.findByRole('tab', { name: 'Decisions & delivery' })
    await user.click(screen.getByRole('button', { name: 'Campus stories' }))
    await user.click(await screen.findByRole('button', { name: 'Review & decide' }))
    await user.click(screen.getByRole('radio', { name: /Other dates/ }))
    const first = new Date()
    first.setMonth(first.getMonth() + 1, 0)
    const day = (offset: number) => dateLabel(localToday(new Date(first.getFullYear(), first.getMonth(), first.getDate() + offset)))
    const starts = within(await screen.findByRole('region', { name: 'Confirmed shoot starts' }))
    await user.click(await starts.findByRole('button', { name: day(0) }))
    const ends = within(await screen.findByRole('region', { name: 'Confirmed shoot ends' }))
    expect(await ends.findByRole('button', { name: day(-1) })).toBeDisabled()
    expect(ends.getByRole('button', { name: day(0) })).toBeEnabled()
    await user.click(ends.getByRole('button', { name: 'Next' }))
    await user.click(await ends.findByRole('button', { name: day(2) }))
    await user.click(screen.getByRole('button', { name: 'Approve & confirm dates' }))
    const confirm = await screen.findByRole('dialog', { name: 'Approve this brief?' })
    expect(confirm).toHaveTextContent(`Confirmed shoot: ${day(0)} – ${day(2)}`)
  })
  it('approves without claiming dates when several proposals remain open',async()=>{
    const lead=createPreviewProductionClient('preview-reviewer'), user=userEvent.setup()
    const softHolds=[1,2].map(day=>({
      id:crypto.randomUUID(),startsAt:new Date(Date.now()+day*86400000).toISOString(),
      endsAt:new Date(Date.now()+day*86400000+3600000).toISOString(),
    }))
    await lead.action('preview-brief',{action:'propose_dates',softHolds,version:1,requestId:crypto.randomUUID()})
    renderPreview()
    await screen.findByRole('button',{name:'Campus stories'})
    await user.selectOptions(screen.getByRole('combobox',{name:/Preview account/}),'preview-reviewer')
    await screen.findByRole('tab',{name:'Decisions & delivery'})
    await user.click(screen.getByRole('button',{name:'Campus stories'}))
    await user.click(await screen.findByRole('button',{name:'Review & decide'}))
    await user.click(screen.getByRole('button',{name:'Approve brief'}))
    await user.click(within(await screen.findByRole('dialog',{name:'Approve this brief?'})).getByRole('button',{name:'Approve brief'}))
    expect(await screen.findByText('Brief approved.',{selector:'.ws-toast p'})).toBeVisible()
    expect(await lead.get('preview-brief')).toMatchObject({status:'approved',shootStartsAt:null})
  })
  it('shows a scheduling decision made before the first approval',async()=>{
    const lead=createPreviewProductionClient('preview-reviewer'), user=userEvent.setup()
    const scheduled=await lead.action('preview-brief',{action:'schedule',softHoldId:'projected',version:1,requestId:crypto.randomUUID()})
    expect(scheduled).toMatchObject({status:'submitted',submission:1})
    renderPreview()
    await screen.findByRole('button',{name:'Campus stories'})
    await user.selectOptions(screen.getByRole('combobox',{name:/Preview account/}),'preview-reviewer')
    await user.click(await screen.findByRole('tab',{name:'Decisions & delivery'}))
    const decision=within(await screen.findByRole('article'))
    expect(decision.getByText('Dates updated')).toBeVisible()
    expect(decision.getByText(/^Confirmed shoot:/)).toBeVisible()
  })
  it('lets configured Production leadership approve and confirms the proposed dates',async()=>{
    const user=userEvent.setup();renderPreview();await screen.findByRole('button',{name:'Campus stories'})
    await user.selectOptions(screen.getByRole('combobox',{name:/Preview account/}),'preview-reviewer');await screen.findByRole('tab',{name:'Decisions & delivery'})
    await user.click(screen.getByRole('button',{name:'Campus stories'}));await user.click(await screen.findByRole('button',{name:'Review & decide'}))
    expect(screen.getByRole('dialog',{name:'Review & activity'})).toBeInTheDocument()
    await user.click(screen.getByRole('button',{name:'Approve & confirm dates'}))
    await user.click(within(await screen.findByRole('dialog',{name:'Approve this brief?'})).getByRole('button',{name:'Approve & confirm dates'}));await screen.findByText(/^Confirmed shoot:/,{selector:'.production-review p'})
    expect(screen.getByText('Brief approved. Shoot dates are confirmed.',{selector:'.ws-toast p'})).toBeInTheDocument()
    expect(screen.getByText('Approved',{selector:'.production-status'})).toBeInTheDocument()
    await user.click(screen.getByRole('tab',{name:'Decisions & delivery'}));await screen.findByRole('heading',{name:'Decisions'})
    expect(await screen.findByText('Decision email: 2 sent')).toBeInTheDocument()
  })
  it('exposes access settings only to administrators and persists reviewer selection',async()=>{
    const user=userEvent.setup();renderPreview();await screen.findByRole('button',{name:'Campus stories'})
    expect(screen.queryByRole('tab',{name:'Production roles'})).not.toBeInTheDocument()
    await user.selectOptions(screen.getByRole('combobox',{name:/Preview account/}),'preview-admin');await user.click(await screen.findByRole('tab',{name:'Production roles'}))
    const reviewer=await screen.findByRole('checkbox',{name:'Production leadership: Alex (Client Services)'});await user.click(reviewer)
    await user.click(screen.getByRole('button',{name:'Save settings'}));expect(await screen.findByText('Production access and notification settings saved.')).toBeInTheDocument();expect(screen.getByText('All changes saved',{selector:'.production-settings-savebar span'})).toHaveClass('production-saved-pulse')
    await user.selectOptions(screen.getByRole('combobox',{name:/Preview account/}),'preview-author');await screen.findByRole('tab',{name:'Decisions & delivery'})
    expect(screen.queryByRole('tab',{name:'Production roles'})).not.toBeInTheDocument()
  })
  it('never substitutes preview records when an authenticated service request fails',async()=>{
    vi.useFakeTimers()
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response('{}',{status:503})))
    render(<AppSessionProvider value={{email:'member@example.org',isAdmin:false,setEmail:vi.fn(),setIsAdmin:vi.fn(),mode:'authenticated',getAccessToken:async()=> 'token',organizations:[{id:'11111111-1111-4111-8111-111111111111',name:'Real org',slug:'real',role:'client_services'}]}}><Production /></AppSessionProvider>)
    await act(async()=>{await vi.advanceTimersByTimeAsync(7100)})
    expect(screen.getByText(/StudioStack is temporarily unavailable/).closest('[role="alert"]')).toBeInTheDocument()
    expect(screen.queryByRole('button',{name:'Campus stories'})).not.toBeInTheDocument()
    expect(screen.queryByText(/Local preview/)).not.toBeInTheDocument()
  })
})

it('protects unsaved brief edits during app navigation while permitting step changes',async()=>{
  const user=userEvent.setup();renderPreview();await screen.findByRole('button',{name:'Campus stories'});
  await user.click(screen.getByRole('button',{name:'New brief'}));await screen.findByRole('heading',{name:'New production brief'});
  await user.type(screen.getByLabelText('Project name * (required)'),'Unfinished production');
  const confirm=vi.fn(()=>false);vi.stubGlobal('confirm',confirm);
  const steps=within(screen.getByRole('navigation',{name:'Brief steps'}));await user.click(steps.getByRole('button',{name:/Project overview/}));await user.click(steps.getByRole('button',{name:/Basics/}));expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  const destination=document.createElement('a');destination.href='/inventory/';document.body.append(destination);
  try{
    const event=new MouseEvent('click',{bubbles:true,cancelable:true,button:0});expect(destination.dispatchEvent(event)).toBe(false)
    const dialog=await screen.findByRole('dialog',{name:'Discard unsaved changes?'});expect(confirm).not.toHaveBeenCalled()
    await user.click(within(dialog).getByRole('button',{name:'Keep editing'}));await waitFor(()=>expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByLabelText('Project name * (required)')).toHaveValue('Unfinished production')
    await user.click(screen.getByRole('button',{name:/Back to briefs/}));await user.click(within(await screen.findByRole('dialog',{name:'Discard unsaved changes?'})).getByRole('button',{name:'Discard changes'}))
    await waitFor(()=>expect(screen.queryByRole('heading',{name:'New production brief'})).not.toBeInTheDocument())
  }finally{destination.remove()}
})

it('holds tab close only while a brief is dirty and follows a blocked link once edits are discarded',async()=>{
  const user=userEvent.setup();renderPreview();
  const unloadBlocked=()=>{const event=new Event('beforeunload',{cancelable:true});window.dispatchEvent(event);return event.defaultPrevented}
  await user.click(await screen.findByRole('button',{name:'New brief'}));
  expect(unloadBlocked()).toBe(false)
  await user.type(await screen.findByLabelText('Project name * (required)'),'Unsaved title');
  expect(unloadBlocked()).toBe(true)
  const destination=document.createElement('a');destination.href='/inventory/';document.body.append(destination);
  const followed=vi.fn((event:MouseEvent)=>event.preventDefault());destination.addEventListener('click',followed)
  try{
    expect(destination.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,button:0}))).toBe(false);expect(followed).not.toHaveBeenCalled()
    await user.click(within(await screen.findByRole('dialog',{name:'Discard unsaved changes?'})).getByRole('button',{name:'Discard changes'}))
    await waitFor(()=>expect(followed).toHaveBeenCalledTimes(1))
    expect(unloadBlocked()).toBe(false)
    expect(Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)).filter(key=>key?.startsWith('studiostack.brief-draft.'))).toEqual([])
  }finally{destination.remove()}
})

it('offers to restore brief edits left unsaved when the tab closed',async()=>{
  const user=userEvent.setup();const first=renderPreview();
  await user.click(await screen.findByRole('button',{name:'New brief'}));
  await user.type(await screen.findByLabelText('Project name * (required)'),'Recovered title');
  const stashed=()=>Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)).find(key=>key?.startsWith('studiostack.brief-draft.'))
  await waitFor(()=>expect(stashed()).toBeDefined())
  const id=stashed()!.slice('studiostack.brief-draft.'.length)
  first.unmount();window.history.replaceState(null,'','/production/?brief='+id);renderPreview()
  await user.click(await screen.findByRole('button',{name:'Restore edits'}))
  expect(await screen.findByLabelText('Project name * (required)')).toHaveValue('Recovered title')
  expect(screen.getByText('Unsaved changes')).toBeInTheDocument()
})

it('lets a preview Production Lead save confirmed crew on an approved shoot',async()=>{
 const api=createPreviewProductionClient('preview-reviewer'),brief=await api.get('preview-brief');await api.action(brief.id,{action:'approve',version:brief.version,requestId:crypto.randomUUID()});
 const user=userEvent.setup();renderPreview();await screen.findByRole('button',{name:'Campus stories'});
 await user.selectOptions(screen.getByRole('combobox',{name:'Preview account'}),'preview-reviewer');await user.click(await screen.findByRole('button',{name:'Campus stories'}));
 expect(screen.queryByRole('button',{name:'Save crew assignments'})).not.toBeInTheDocument();
 await user.click(within(screen.getByRole('region',{name:'Brief progress'})).getByRole('button',{name:'Assign crew'}));
 const save=await screen.findByRole('button',{name:'Save crew assignments'});
 expect(save.closest('form')).not.toBeNull();
 expect(save.closest('form')?.parentElement?.closest('form')).toBeNull();
 await waitFor(()=>expect(save).toBeEnabled());await user.click(screen.getByRole('checkbox',{name:'Alex (Client Services)'}));await user.click(save);
 await waitFor(async()=>expect((await api.get(brief.id)).crew).toContainEqual(expect.objectContaining({userId:'preview-author'})));
})

it('offers the Production role both brief creation flows',async()=>{
 const lead=createPreviewProductionClient('preview-reviewer')
 const idea=await lead.createIdea({id:crypto.randomUUID(),title:'Selected idea',pitch:'Campus profile',clientAccountId:null})
 await lead.updateIdea(idea.id,{title:idea.title,pitch:idea.pitch,clientAccountId:null,status:'selected',version:idea.version})
 await expect(lead.create(emptyBrief(),crypto.randomUUID())).resolves.toMatchObject({status:'draft'})
 const user=userEvent.setup()
 renderPreview()
 await user.selectOptions(screen.getByRole('combobox',{name:'Preview account'}),'preview-reviewer')
 await user.click(await screen.findByRole('tab',{name:'Ideas & pitches'}))
 await screen.findByText(idea.title)
 expect(screen.getByRole('button',{name:'Create brief from pitch'})).toBeInTheDocument()
 await user.click(screen.getByRole('tab',{name:'Briefs'}))
 expect(screen.getByRole('button',{name:'New brief'})).toBeInTheDocument()
})

it('converts a selected pitch into a visible draft with its client account',async()=>{
 const lead=createPreviewProductionClient('preview-reviewer'),idea=await lead.createIdea({id:crypto.randomUUID(),title:'Example selected pitch',pitch:'An example story.',clientAccountId:'preview-client'});await lead.updateIdea(idea.id,{title:idea.title,pitch:idea.pitch,clientAccountId:idea.clientAccountId,status:'selected',version:idea.version});
 const user=userEvent.setup();renderPreview();await user.click(await screen.findByRole('tab',{name:'Ideas & pitches'}));await user.click(await screen.findByRole('button',{name:'Create brief from pitch'}));
 expect(await screen.findByLabelText('Project name * (required)')).toHaveValue(idea.title);expect(screen.getByLabelText('Client * (required)')).toHaveValue('Example client');expect(screen.getByLabelText('Client account')).toHaveValue('preview-client');
})

it('creates and selects a client inside a brief without saving or discarding other draft edits',async()=>{
 const user=userEvent.setup();renderPreview();await user.click(await screen.findByRole('button',{name:'New brief'}));
 expect(screen.queryByRole('option',{name:'+ Add a new client account…'})).not.toBeInTheDocument();
 await user.click(await screen.findByRole('button',{name:/Back to briefs/}))
 await user.selectOptions(screen.getByRole('combobox',{name:'Preview account'}),'preview-admin');
 await user.click(await screen.findByRole('button',{name:'New brief'}));
 await user.type(await screen.findByLabelText('Project name * (required)'),'Example unsaved client brief');
 const account=screen.getByLabelText('Client account');
 expect(account).toHaveDisplayValue('Choose an account or enter a client below');
 expect(within(account).getAllByRole('option')[0]).toHaveTextContent('+ Add a new client account…');
 await user.selectOptions(account,'+ Add a new client account…');
 const dialog=screen.getByRole('dialog',{name:'Add a client account'});
 await user.click(within(dialog).getByRole('button',{name:'Create & select client'}));
 expect(within(dialog).getByRole('alert')).toHaveTextContent('Enter a client account name.');
 await user.type(within(dialog).getByLabelText('Client account name'),'Example inline client{Enter}');
 await waitFor(()=>expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
 await waitFor(()=>expect(screen.getByLabelText('Client account')).toHaveDisplayValue('Example inline client'));
 expect(screen.getByLabelText('Client * (required)')).toHaveValue('Example inline client');
 expect(screen.getByLabelText('Project name * (required)')).toHaveValue('Example unsaved client brief');
 expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
 const api=createPreviewProductionClient('preview-admin'),unsaved=(await api.list()).items.find(b=>b.status==='draft'&&b.ownerId==='preview-admin')!;
 expect(unsaved.data.projectName).toBe('');expect(unsaved.data.clientAccountId).toBeFalsy();
 await user.click(screen.getByRole('button',{name:'Save draft'}));await screen.findByText('All changes saved');
 expect((await api.get(unsaved.id)).data).toMatchObject({projectName:'Example unsaved client brief',client:'Example inline client',clientAccountId:expect.any(String)});
})

it('puts file controls in their matching guided steps and keeps draft text across steps',async()=>{
 const user=userEvent.setup();renderPreview();await user.click(await screen.findByRole('button',{name:'New brief'}));
 const step=(name:string)=>user.click(within(screen.getByRole('navigation',{name:'Brief steps'})).getByRole('button',{name:new RegExp(name)}));
 expect(screen.getByRole('link',{name:'Official production template 1'})).toBeVisible();
 await step('Project overview');expect(screen.getByRole('button',{name:'Upload Creative brief (PDF)'})).toBeVisible();await user.type(screen.getByLabelText('Project summary * (required)'),'An example brief summary.');
 await step('Creative direction');for(const name of ['Storyboard (optional)','Other references','Brand guidelines','Logos, graphics & lower thirds'])expect(screen.getByRole('button',{name:`Upload ${name}`})).toBeVisible();
 expect(screen.queryByRole('button',{name:'Upload Creative brief (PDF)'})).not.toBeInTheDocument();
 await step('Paperwork');for(const name of ['Location permission / shoot agreement','Signed release forms','Shot list','Signed consent forms'])expect(screen.getByRole('button',{name:`Upload ${name}`})).toBeVisible();
 expect(screen.getByLabelText('Permits required?')).toBeVisible();expect(screen.getByLabelText('Who provides releases?')).toBeVisible();
 await step('Project overview');expect(screen.getByLabelText('Project summary * (required)')).toHaveValue('An example brief summary.');
 expect(within(screen.getByRole('navigation',{name:'Brief steps'})).queryByRole('button',{name:/Attachments/})).not.toBeInTheDocument();
})

it('keeps briefs sectioned with a separated Summary step after submission and across reopen',async()=>{
 const user=userEvent.setup();renderPreview();await screen.findByRole('button',{name:'Campus stories'});
 await user.click(screen.getByRole('button',{name:/New brief/}));await screen.findByRole('heading',{name:'New production brief'});
 const stepsNav=()=>within(screen.getByRole('navigation',{name:'Brief steps'}));
 await user.type(screen.getByLabelText('Project name * (required)'),'Sectioned submission');
 await user.type(screen.getByLabelText('Client * (required)'),'Example client');
 await user.type(screen.getByLabelText('Account / project managers * (required)'),'Alex');
 await user.type(screen.getByLabelText('Target delivery date * (required)'),'2099-12-20');
 await user.click(screen.getByLabelText(/Video Editing/));
 await user.click(stepsNav().getByRole('button',{name:/Project overview/}));
 for(const [label,value] of [['Project summary * (required)','Summarize the project.'],['Primary objective * (required)','Deliver polished edits.'],['Target audience * (required)','Students'],['Where will the content appear? * (required)','Instagram']]) await user.type(screen.getByLabelText(label),value);
 await user.click(stepsNav().getByRole('button',{name:/Deliverables/}));
 await user.type(screen.getByLabelText('Deliverables and quantity * (required)'),'Two vertical reels.');
 await user.click(stepsNav().getByRole('button',{name:/Post-production/}));
 await user.type(screen.getByLabelText('Editing style / direction * (required)'),'Brisk pacing.');
 await user.click(screen.getByRole('button',{name:'Save draft'}));await screen.findByText('All changes saved');
 await user.click(stepsNav().getByRole('button',{name:/Review & submit/}));
 await user.click(screen.getByRole('button',{name:'Submit for review'}));
 await screen.findByText('Brief submitted for review.',{selector:'.ws-toast p'});

 // Post-submission: stays inside BriefSteps with Summary instead of reverting to an unsectioned anchor form.
 expect(screen.queryByRole('navigation',{name:'Brief sections'})).not.toBeInTheDocument();
 expect(stepsNav().getByRole('button',{name:/Summary/})).toHaveAttribute('aria-current','step');
 expect(screen.getByRole('heading',{name:'Request overview'})).toBeInTheDocument();
 expect(screen.getByRole('heading',{name:'Schedule & readiness'})).toBeInTheDocument();
 expect(screen.getByRole('heading',{name:'Sections & attachments'})).toBeInTheDocument();
 expect(screen.queryByRole('button',{name:'Save draft'})).not.toBeInTheDocument();
 expect(screen.queryByRole('button',{name:'Submit for review'})).not.toBeInTheDocument();

 // All sections remain navigable and disabled with tile styling preserved.
 await user.click(screen.getByRole('button',{name:/View Basics/}));
 expect(screen.getByLabelText('Project name * (required)')).toBeDisabled();
 expect(screen.getByLabelText('Project name * (required)')).toHaveValue('Sectioned submission');
 expect(screen.getByLabelText(/Video Editing/).closest('fieldset')).toHaveClass('production-type-tiles');
 await user.click(screen.getByRole('button',{name:'Next: Project overview'}));
 expect(screen.getByLabelText('Project summary * (required)')).toBeDisabled();
 expect(screen.getByLabelText('Project summary * (required)')).toHaveValue('Summarize the project.');

 // Withdraw and reopen as draft preserves sectioned layout throughout.
 await user.click(screen.getByRole('button',{name:'Review & activity'}));
 await user.click(screen.getByRole('button',{name:'Withdraw request'}));
 await user.click(within(await screen.findByRole('dialog',{name:'Withdraw this request?'})).getByRole('button',{name:'Withdraw request'}));
 await screen.findByText('Withdrawn',{selector:'.production-status'});
 expect(screen.getByRole('navigation',{name:'Brief steps'})).toBeInTheDocument();
 await user.click(screen.getByRole('button',{name:'Reopen as draft'}));
 await screen.findByText('Draft',{selector:'.production-status'});
 expect(stepsNav().getByRole('button',{name:/Review & submit/})).toBeInTheDocument();
 expect(screen.getByLabelText('Project summary * (required)')).toBeEnabled();
})

it('opens historical denied briefs sectioned without past-date errors and keeps print preview complete',async()=>{
 const historical={
  id:'hist-1',organizationId:'cache-org',ownerId:'member',ownerName:'Alex',status:'denied' as const,version:2,submission:2,
  data:{...emptyBrief(),projectName:'Past documentary',client:'UF Campus',managers:'Alex',deliveryDate:'2020-01-15',productionTypes:['Videography' as const],fields:{summary:'Document campus life.',objective:'Highlight students.',audience:'Prospective students',platform:'YouTube',deliverables:'One film.',shootEstimate:'Jan 2020',location:'Plaza of the Americas'}},
  shootStartsAt:null,shootEndsAt:null,createdAt:'2020-01-01T00:00:00Z',updatedAt:'2020-01-05T00:00:00Z',
  events:[{id:'e1',actorId:'rev',actorName:'Jordan',kind:'denied',comment:'Schedule conflict on campus.',section:'On-site production',version:2,createdAt:'2020-01-05T00:00:00Z',snapshot:null}],
  attachments:[]
 };
 setCached('production:cache-org',{briefs:[historical],clients:[],deliveries:[],access:{userId:'member',canCreateBrief:true,canReview:false,canAdminister:false,isExecutive:false,notificationsConfigured:true}});
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>url.endsWith('/briefs/hist-1')?Response.json(historical):url.endsWith('/access')?Response.json({userId:'member',canCreateBrief:true,canReview:false,canAdminister:false,isExecutive:false,notificationsConfigured:true}):Response.json({items:url.includes('/briefs?')?[historical]:[],nextCursor:null})));
 const user=userEvent.setup();
 render(<AppSessionProvider value={{email:'member@example.org',isAdmin:false,setEmail:vi.fn(),setIsAdmin:vi.fn(),mode:'authenticated',getAccessToken:async()=> 'token',organizations:[{id:'cache-org',name:'Agency',slug:'agency',role:'client_services'}]}}><Production /></AppSessionProvider>);
 await user.click(await screen.findByRole('button',{name:'Past documentary'}));
 expect(screen.queryByRole('navigation',{name:'Brief sections'})).not.toBeInTheDocument();
 const delivery=await screen.findByLabelText('Target delivery date * (required)');
 expect(delivery).toBeDisabled();
 expect(delivery).not.toHaveAttribute('aria-invalid');
 expect(screen.queryByText('Target delivery date is in the past.')).not.toBeInTheDocument();
 await user.click(within(screen.getByRole('navigation',{name:'Brief steps'})).getByRole('button',{name:/Summary/}));
 const decision=screen.getByRole('region',{name:'Latest decision'});
 expect(within(decision).getByText('Schedule conflict on campus.')).toBeInTheDocument();
 await user.click(screen.getByRole('button',{name:'Print or save as PDF'}));
 expect(screen.getByText('Document campus life.')).toBeInTheDocument();
 expect(screen.getByText('One film.')).toBeInTheDocument();
 invalidateCache();
})
it('marks required fields with a red asterisk and places Save draft before Back',async()=>{
 invalidateCache();
 const user=userEvent.setup();
 renderPreview();await screen.findByRole('button',{name:'Campus stories'});
 await user.click(screen.getByRole('button',{name:/New brief/}));await screen.findByRole('heading',{name:'New production brief'});
 const input=screen.getByLabelText('Project name * (required)');
 const label=input.closest('label');
 expect(label?.querySelector('.production-required')).toHaveTextContent('*');
 expect(label?.querySelector('.ws-sr-only')).toHaveTextContent('(required)');
 const actions=document.querySelector('.production-savebar-actions');
 expect(actions).not.toBeNull();
 const buttons=within(actions as HTMLElement).getAllByRole('button').map(b=>b.textContent?.trim());
 expect(buttons).toEqual(['Save draft','Back','Next: Project overview']);
 invalidateCache();
})
