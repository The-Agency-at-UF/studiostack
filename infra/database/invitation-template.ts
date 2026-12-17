import { buildSync } from 'esbuild'
import { account, region, trust } from './resources'

export const invitationSender = 'rmckenzie1@ufl.edu'

export function invitationDelivery(env: 'dev' | 'prod', origin: string, sender = invitationSender) {
  const name = `studiostack-${env}-invitation-message`
  const logArn = `arn:aws:logs:${region}:${account}:log-group:/aws/lambda/${name}:*`
  const code = buildSync({
    entryPoints: ['backend/accounts/invitation-message.ts'], bundle: true, write: false,
    platform: 'node', format: 'cjs', target: 'node24',
  }).outputFiles[0].text
  return {
    pool: {
      // Let the trigger render both personalized and generic invites without a competing pool template.
      AdminCreateUserConfig: { AllowAdminCreateUserOnly: false },
      EmailConfiguration: {
        EmailSendingAccount: 'DEVELOPER',
        SourceArn: `arn:aws:ses:${region}:${account}:identity/${sender}`,
        From: `StudioStack <${sender}>`,
      },
      LambdaConfig: { CustomMessage: { 'Fn::GetAtt': ['InvitationMessage', 'Arn'] } },
    },
    resources: {
      InvitationLogs: { Type: 'AWS::Logs::LogGroup', Properties: { LogGroupName: `/aws/lambda/${name}`, RetentionInDays: 14 } },
      InvitationRole: { Type: 'AWS::IAM::Role', Properties: {
        AssumeRolePolicyDocument: trust,
        Policies: [{ PolicyName: 'invitation-logs', PolicyDocument: { Version: '2012-10-17', Statement: [
          { Effect: 'Allow', Action: ['logs:CreateLogStream', 'logs:PutLogEvents'], Resource: logArn },
        ] } }],
      } },
      InvitationMessage: { Type: 'AWS::Lambda::Function', DependsOn: 'InvitationLogs', Properties: {
        FunctionName: name, Runtime: 'nodejs24.x', Handler: 'index.handler', Timeout: 5,
        Role: { 'Fn::GetAtt': ['InvitationRole', 'Arn'] }, Code: { ZipFile: code },
        Environment: { Variables: { STUDIOSTACK_ORIGIN: origin } },
      } },
      InvitationPermission: { Type: 'AWS::Lambda::Permission', Properties: {
        FunctionName: { Ref: 'InvitationMessage' }, Action: 'lambda:InvokeFunction',
        Principal: 'cognito-idp.amazonaws.com', SourceAccount: account, SourceArn: { 'Fn::GetAtt': ['Pool', 'Arn'] },
      } },
    },
  }
}
