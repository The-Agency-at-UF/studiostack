// @vitest-environment node
import { runInNewContext } from 'node:vm'
import { expect, it } from 'vitest'
import { workspaceInvitationEmail } from '../../backend/accounts/worker'
import { devAuthInfrastructure } from '../../infra/database/dev-auth'
import { productionAuthInfrastructure } from '../../infra/production/auth'

const origin = 'https://studio.example.org'
function expectBrand(html: string) {
  expect(html).toContain('alt="StudioStack"')
  expect(html).toContain('src="' + origin + '/_next/static/media/StudioStack.')
  expect(html.match(/<a href="[^"]+"/g)).toEqual([`<a href="${origin}/login/"`])
  expect(html).toContain('Sign in to StudioStack</a>')
  expect(html).toContain('bgcolor="#5302d8"')
}

const job = { displayName: 'María José', organizationName: 'Studio North', role: 'client_services' }

it('welcomes an invited member by name with their workspace, role and next step', () => {
  const email = workspaceInvitationEmail(job, origin)
  expect(email.Subject.Data).toBe('Join Studio North on StudioStack')
  expectBrand(email.Body.Html.Data)
  expect(email.Body.Html.Data).toContain('Client Services')
  expect(email.Body.Html.Data).not.toContain('Temporary password')
  const message = email.Body.Text.Data
  expect(message).toContain('Hi María José,')
  expect(message).toContain('Studio North')
  expect(message).toContain('Client Services')
  expect(message).toContain(origin + '/login/')
  expect(message).toContain('seven days')
})

it('avoids greeting someone by email and keeps workspace names on one line', () => {
  const email = workspaceInvitationEmail({ ...job, displayName: 'member@example.org', organizationName: 'Studio\r\nNorth' }, origin)
  expect(email.Body.Text.Data).toMatch(/^Hi there,/)
  expect(email.Body.Text.Data).not.toContain('member@example.org')
  expect(email.Subject.Data).toBe('Join Studio North on StudioStack')
})

it('escapes invitation text without creating a second link or a Cognito token', () => {
  const email = workspaceInvitationEmail({ ...job, displayName: '<img>{####}', organizationName: 'A&B <a href="bad">' }, origin)
  expectBrand(email.Body.Html.Data)
  expect(email.Body.Html.Data).toContain('&lt;img&gt;&#123;####&#125;')
  expect(email.Body.Html.Data).toContain('A&amp;B &lt;a')
})

it.each([devAuthInfrastructure, productionAuthInfrastructure])('brands invitations and account codes in the bundled Cognito trigger', async build => {
  const { Pool, InvitationPermission, InvitationMessage } = build(origin).Resources
  expect(Pool.Properties.EmailConfiguration.EmailSendingAccount).toBe('DEVELOPER')
  expect(Pool.Properties.LambdaConfig.CustomMessage).toEqual({ 'Fn::GetAtt': ['InvitationMessage', 'Arn'] })
  expect(InvitationPermission.Properties.SourceArn).toEqual({ 'Fn::GetAtt': ['Pool', 'Arn'] })

  // Execute exactly the inline Lambda that CloudFormation will install.
  const { Code, Environment } = InvitationMessage.Properties
  const context = { URL, module: { exports: {} }, process: { env: Environment.Variables } }
  const handle = runInNewContext(Code.ZipFile + '\nmodule.exports.handler', context)
  const request = {
    clientMetadata: { displayName: job.displayName, workspace: job.organizationName },
    codeParameter: '{temporary}', usernameParameter: '{account}',
  }
  const triggerSource = 'CustomMessage_AdminCreateUser'
  const generic = await handle({ triggerSource, request: { usernameParameter: '{username}', codeParameter: '{####}' }, response: {} })
  expect(generic.response.emailSubject).toContain('Welcome to StudioStack')
  expect(generic.response.emailMessage).toContain('{####}')
  expect(generic.response.emailMessage).toContain('{username}')
  const { response } = await handle({ triggerSource, request, response: {} })
  expectBrand(response.emailMessage)
  expect(response.emailMessage.split('{temporary}')).toHaveLength(2)
  expect(response.emailSubject).toBe('Welcome to Studio North on StudioStack')
  expect(response.emailMessage).toContain('Welcome, María José!')
  expect(response.emailMessage).toContain('<strong>Studio North</strong>')
  expect(response.emailMessage).toContain('{temporary}')
  expect(response.emailMessage).toContain('{account}')
  expect(response.emailMessage).toContain(origin + '/login/')

  const clientMetadata = { displayName: 'user@example.org', workspace: 'R&D\r\n<img>{####}' }
  const fallback = await handle({ triggerSource, request: { ...request, clientMetadata }, response: {} })
  expect(fallback.response.emailMessage).toContain('Welcome to StudioStack!')
  expect(fallback.response.emailMessage).toContain('R&amp;D &lt;img&gt;&#123;####&#125;')
  expect(fallback.response.emailSubject).not.toMatch(/[\r\n{}<>]/)
  expect((await handle({ triggerSource, request: {}, response: {} })).response).toEqual({})

  for (const [source, label] of [
    ['SignUp', 'Verification code'], ['ResendCode', 'Verification code'],
    ['VerifyUserAttribute', 'Verification code'], ['UpdateUserAttribute', 'Verification code'],
    ['ForgotPassword', 'Password reset code'], ['Authentication', 'Sign-in code'],
  ]) {
    const triggerSource = 'CustomMessage_' + source
    const { response } = await handle({ triggerSource, request: { ...request, usernameParameter: null, codeParameter: '{####}' }, response: {} })
    expect(response.emailMessage).toContain('alt="StudioStack"')
    expect(response.emailMessage).toContain(label)
    expect(response.emailMessage.split('{####}')).toHaveLength(2)
    expect(response.emailMessage).not.toMatch(/Studio North|María José|<a href/)
    expect(response.emailSubject).toContain('StudioStack')
    expect((await handle({ triggerSource, request: {}, response: {} })).response).toEqual({})
  }
})
