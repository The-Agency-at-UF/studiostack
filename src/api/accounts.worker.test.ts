// @vitest-environment node
import {describe,expect,it,vi} from 'vitest'
import type {APIGatewayProxyEventV2WithJWTAuthorizer} from 'aws-lambda'
import {reconcileDeletion} from '../../backend/accounts/deletion'
import {deliverInvitations,handleDirectory} from '../../backend/accounts/worker'
import {accountInfrastructure} from '../../infra/production/accounts'
const id='11111111-1111-4111-8111-111111111111',org='22222222-2222-4222-8222-222222222222'
const config={apiId:'vugf6fpl4k',issuer:'https://cognito-idp.us-east-2.amazonaws.com/us-east-2_test',clientId:'client'}
function event(body?:unknown,routeKey=body?'POST /account/invitations/{invitationId}/accept':'GET /account/invitations'){return {version:'2.0',routeKey,headers:{authorization:'Bearer synthetic-token'},pathParameters:{invitationId:id,requestId:id},body:body?JSON.stringify(body):undefined,isBase64Encoded:false,requestContext:{apiId:config.apiId,http:{method:routeKey.split(' ')[0]},authorizer:{jwt:{claims:{iss:config.issuer,client_id:config.clientId,token_use:'access',sub:id,exp:String(Date.now()/1000+600),scope:'aws.cognito.signin.user.admin'}}}}} as unknown as APIGatewayProxyEventV2WithJWTAuthorizer}
const attributes=[{Name:'sub',Value:id},{Name:'email',Value:'verified@example.org'},{Name:'email_verified',Value:'true'}]
describe('verified invitation bridge and delivery',()=>{
  const claim={statusCode:409,error:'in use',accountClaim:{previousSubject:org}}
  it.each(['deleted','active'] as const)('asks Cognito once about the other sign-in holding the email (%s) and retries with the answer',async state=>{
    const store=vi.fn().mockResolvedValueOnce(claim).mockResolvedValueOnce({items:[]}),signInState=vi.fn().mockResolvedValue(state)
    expect((await handleDirectory(event(),config,{getUser:async()=>({UserAttributes:attributes}),store,signInState})).statusCode).toBe(200)
    expect(signInState).toHaveBeenCalledExactlyOnceWith(org)
    expect(store).toHaveBeenLastCalledWith({action:'list',identity:{issuer:config.issuer,subject:id,email:'verified@example.org'},previousSignIn:{subject:org,state}})
  })
  it('refuses with a conflict when the email stays claimed or Cognito cannot be asked',async()=>{
    const store=vi.fn().mockResolvedValue(claim)
    expect((await handleDirectory(event(),config,{getUser:async()=>({UserAttributes:attributes}),store,signInState:async()=>'active'})).statusCode).toBe(409)
    expect(store).toHaveBeenCalledTimes(2)
    const once=vi.fn().mockResolvedValue(claim)
    expect((await handleDirectory(event(),config,{getUser:async()=>({UserAttributes:attributes}),store:once})).statusCode).toBe(409)
    expect(once).toHaveBeenCalledTimes(1)
  })
  it('never takes the previous sign-in from the HTTP request',async()=>{
    const store=vi.fn()
    expect((await handleDirectory(event({organizationId:org,previousSignIn:{subject:org,state:'deleted'}}),config,{getUser:async()=>({UserAttributes:attributes}),store,signInState:async()=>'deleted'})).statusCode).toBe(400)
    expect(store).not.toHaveBeenCalled()
  })
  it('uses authoritative Cognito email and binds acceptance to the authenticated subject',async()=>{
    const store=vi.fn().mockResolvedValue({organizationId:org}),getUser=vi.fn().mockResolvedValue({UserAttributes:attributes})
    expect((await handleDirectory(event({organizationId:org}),config,{getUser,store})).statusCode).toBe(200)
    expect(store).toHaveBeenCalledExactlyOnceWith({action:'accept',invitationId:id,organizationId:org,identity:{issuer:config.issuer,subject:id,email:'verified@example.org'}})
  })
  it.each([{UserAttributes:attributes.filter(a=>a.Name!=='email_verified')},{UserAttributes:attributes.map(a=>a.Name==='sub'?{...a,Value:org}:a)}])('rejects unverified or mismatched identities',async({UserAttributes})=>{
    const store=vi.fn();expect((await handleDirectory(event(),config,{getUser:async()=>({UserAttributes}),store})).statusCode).toBe(403);expect(store).not.toHaveBeenCalled()
  })
  it('rejects supplied identity/email fields in HTTP requests',async()=>{
    const store=vi.fn();expect((await handleDirectory(event({organizationId:org,email:'attacker@example.org'}),config,{getUser:async()=>({UserAttributes:attributes}),store})).statusCode).toBe(400);expect(store).not.toHaveBeenCalled()
  })
  it.each([
    ['GET /account/onboarding',undefined,{action:'overview'}],
    ['POST /account/onboarding/domain-joins',{organizationId:org},{action:'join-domain',role:'production',organizationId:org}],
    ['POST /account/onboarding/code-joins',{code:' abcd-efgh-jk ',role:'client_services'},{action:'join-code',role:'client_services',code:'abcd-efgh-jk'}],
    ['POST /account/onboarding/access-requests',{organizationId:org,message:'Fall shoot crew'},{action:'request-access',role:'production',organizationId:org,message:'Fall shoot crew'}],
    ['POST /account/onboarding/access-requests',{organizationId:org,message:''},{action:'request-access',role:'production',organizationId:org}],
    ['POST /account/onboarding/access-requests/{requestId}/withdraw',{organizationId:org},{action:'withdraw-request',requestId:id,organizationId:org}],
    ['POST /account/onboarding/searches',{query:' agency '},{action:'search',query:'agency'}],
  ])('maps %s to a verified directory action',async(routeKey,body,expected)=>{
    const store=vi.fn().mockResolvedValue({}),getUser=vi.fn().mockResolvedValue({UserAttributes:attributes})
    expect((await handleDirectory(event(body,routeKey),config,{getUser,store})).statusCode).toBe(200)
    expect(store).toHaveBeenCalledExactlyOnceWith({...expected,identity:{issuer:config.issuer,subject:id,email:'verified@example.org'}})
  })
  it('passes rate limits through and refuses identity fields on onboarding routes',async()=>{
    const getUser=vi.fn().mockResolvedValue({UserAttributes:attributes})
    expect((await handleDirectory(event({code:'ABCDEFGHJK'},'POST /account/onboarding/code-joins'),config,{getUser,store:vi.fn().mockResolvedValue({statusCode:429,error:'Too many'})})).statusCode).toBe(429)
    const store=vi.fn()
    for(const [routeKey,body] of [['POST /account/onboarding/domain-joins',{organizationId:org,email:'attacker@example.org'}],['POST /account/onboarding/code-joins',{code:'ABCDEFGHJK',organizationId:org}],['POST /account/onboarding/access-requests',{organizationId:org,role:'admin'}],['DELETE /account/onboarding/access-requests',{organizationId:org}],['POST /account/onboarding/searches',{query:'agency',email:'attacker@example.org'}],['POST /account/onboarding/searches',{query:'x'.repeat(81)}]] as const)
      expect((await handleDirectory(event(body,routeKey),config,{getUser,store})).statusCode).toBeGreaterThanOrEqual(400)
    expect(store).not.toHaveBeenCalled()
  })
  it('deletes StudioStack data before the Cognito user, without needing a verified email',async()=>{
    const order:string[]=[],store=vi.fn(async()=>{order.push('store');return {deleted:true}}),remove=vi.fn(async()=>{order.push('cognito')})
    const getUser=vi.fn().mockResolvedValue({UserAttributes:attributes.filter(a=>a.Name==='sub')})
    expect((await handleDirectory(event({},'POST /account/delete'),config,{getUser,store,deleteUser:remove})).statusCode).toBe(200)
    expect(store).toHaveBeenCalledExactlyOnceWith({action:'delete-account',identity:{issuer:config.issuer,subject:id,email:''},deletionUsername:id})
    expect(remove).toHaveBeenCalledExactlyOnceWith('synthetic-token');expect(order).toEqual(['store','cognito'])
  })
  it('keeps the Cognito user when the database refuses the deletion or the subject does not match',async()=>{
    const remove=vi.fn(),getUser=vi.fn().mockResolvedValue({UserAttributes:attributes})
    const refused=await handleDirectory(event({},'POST /account/delete'),config,{getUser,store:vi.fn().mockResolvedValue({statusCode:409,error:'Make someone else an owner of Studio before deleting your account'}),deleteUser:remove})
    expect(refused.statusCode).toBe(409);expect(JSON.parse(String(refused.body)).error).toMatch(/owner of Studio/)
    const store=vi.fn()
    expect((await handleDirectory(event({},'POST /account/delete'),config,{getUser:async()=>({UserAttributes:attributes.map(a=>a.Name==='sub'?{...a,Value:org}:a)}),store,deleteUser:remove})).statusCode).toBe(403)
    expect((await handleDirectory(event({email:'x@example.org'},'POST /account/delete'),config,{getUser,store,deleteUser:remove})).statusCode).toBe(400)
    expect(store).not.toHaveBeenCalled();expect(remove).not.toHaveBeenCalled()
  })
  it.each([['TooManyRequestsException','retry'],['MessageRejected','failed'],['TimeoutError','uncertain']])('handles %s without blindly resending',async(name,outcome)=>{
    const job={id,organizationId:org,organizationName:'Studio',email:'a@example.org',displayName:'A',role:'production',attempts:1,leaseToken:id},store=vi.fn().mockResolvedValueOnce({jobs:[job]}).mockResolvedValue({updated:true}),send=vi.fn().mockRejectedValue(Object.assign(new Error('Synthetic'),{name}))
    await deliverInvitations({store,prepare:async job=>()=>send(job)});expect(send).toHaveBeenCalledTimes(1);expect(store).toHaveBeenLastCalledWith(expect.objectContaining({outcome,leaseToken:id}))
  })
  it('creates only JWT account routes and scoped directory/delivery permissions',()=>{
    const template=accountInfrastructure({environment:'dev',artifactBucket:'studio-stack-photos-dev',artifactKey:'deployments/accounts/test.zip',pool:'us-east-2_test',client:'client',apiId:config.apiId,authorizerId:'auth',sender:'owner@example.org',webUrl:'https://studio.example.org'})
    const serialized=JSON.stringify(template);expect(serialized).toContain('cognito-idp:AdminCreateUser');expect(serialized).not.toMatch(/AdminSetUserPassword|AdminAddUserToGroup|studiostack-prod|NAT|secretsmanager:GetSecretValue/)
    const routes=Object.values(template.Resources).filter((r)=> (r as {Type:string}).Type==='AWS::ApiGatewayV2::Route') as {Properties:{AuthorizationType:string}}[]
    expect(routes).toHaveLength(9);expect(routes.every(r=>r.Properties.AuthorizationType==='JWT')).toBe(true)
    expect((template.Resources.Recovery as {Properties:{ScheduleExpression:string}}).Properties.ScheduleExpression).toBe('cron(0 9 * * ? *)')
  })
})


it('LOGIC-006: an interrupted provider deletion can recover by verified immutable subject',async()=>{
 const completeDeletion=vi.fn().mockResolvedValue(undefined),deleteUser=vi.fn().mockRejectedValue(new Error('Provider temporarily unavailable'))
 const store=vi.fn().mockResolvedValue({deleted:true})
 const response=await handleDirectory(event({},'POST /account/delete'),config,{
  getUser:async()=>({UserAttributes:attributes,Username:'old-login'}),store,deleteUser,completeDeletion
 })
 expect(response.statusCode).toBe(503)
 expect(store).toHaveBeenCalledWith(expect.objectContaining({action:'delete-account',deletionUsername:'old-login'}))
 expect(completeDeletion).not.toHaveBeenCalled()
 const get=vi.fn().mockResolvedValue({subject:id}),remove=vi.fn().mockResolvedValue(undefined)
 await reconcileDeletion({issuer:config.issuer,subject:id,username:'old-login'},config.issuer,{get,remove})
 expect(get).toHaveBeenCalledExactlyOnceWith(id)
 expect(remove).toHaveBeenCalledExactlyOnceWith(id)
})

it('LOGIC-006: recovery leaves a reassigned provider username untouched',async()=>{
 const notFound=Object.assign(new Error('Subject no longer exists'),{name:'UserNotFoundException'})
 const get=vi.fn().mockRejectedValueOnce(notFound).mockResolvedValueOnce({subject:org}),remove=vi.fn()
 await reconcileDeletion({issuer:config.issuer,subject:id,username:'reused-login'},config.issuer,{get,remove})
 expect(remove).not.toHaveBeenCalled()
 expect(get.mock.calls).toEqual([[id],['reused-login']])
})
