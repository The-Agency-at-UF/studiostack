import { invitationDelivery } from '../database/invitation-template'
import {studioStackPasswordPolicy,studioStackAccountRecovery} from '../database/auth-policy'
import {account,region} from '../database/resources'
/** Separate retained production identities; email-verified signup, email recovery and native SRP login. */
export function productionAuthInfrastructure(origin:string){
 if(new URL(origin).protocol!=='https:'||new URL(origin).origin!==origin||new URL(origin).hostname==='localhost')throw new Error('An exact HTTPS production origin is required')
  const invitation = invitationDelivery('prod', origin)
  return {AWSTemplateFormatVersion:'2010-09-09',Description:'StudioStack production user authentication',Resources:{
  ...invitation.resources,
  Pool:{Type:'AWS::Cognito::UserPool',DeletionPolicy:'Retain',UpdateReplacePolicy:'Retain',Properties:{UserPoolName:'studiostack-prod-users',UserPoolTier:'LITE',DeletionProtection:'ACTIVE',UsernameAttributes:['email'],UsernameConfiguration:{CaseSensitive:false},AutoVerifiedAttributes:['email'],Schema:[{Name:'email',Required:true,Mutable:true}],...invitation.pool,AccountRecoverySetting:studioStackAccountRecovery,Policies:{PasswordPolicy:studioStackPasswordPolicy},MfaConfiguration:'OFF',UserPoolTags:{ManagedBy:'StudioStack',Environment:'prod'}}},
  ResourceServer:{Type:'AWS::Cognito::UserPoolResourceServer',Properties:{UserPoolId:{Ref:'Pool'},Identifier:'studiostack-api',Name:'StudioStack API',Scopes:[{ScopeName:'access',ScopeDescription:'Organization permissions enforced by database membership'}]}},
  Client:{Type:'AWS::Cognito::UserPoolClient',DependsOn:'ResourceServer',Properties:{UserPoolId:{Ref:'Pool'},ClientName:'studiostack-prod-web',GenerateSecret:false,AllowedOAuthFlowsUserPoolClient:true,AllowedOAuthFlows:['code'],AllowedOAuthScopes:['openid','profile','email','aws.cognito.signin.user.admin','studiostack-api/access'],SupportedIdentityProviders:['COGNITO'],CallbackURLs:[origin+'/login/'],LogoutURLs:[origin+'/'],PreventUserExistenceErrors:'ENABLED',EnableTokenRevocation:true,ExplicitAuthFlows:['ALLOW_USER_SRP_AUTH','ALLOW_REFRESH_TOKEN_AUTH'],AccessTokenValidity:15,IdTokenValidity:15,RefreshTokenValidity:1,TokenValidityUnits:{AccessToken:'minutes',IdToken:'minutes',RefreshToken:'days'}}},
  Domain:{Type:'AWS::Cognito::UserPoolDomain',Properties:{UserPoolId:{Ref:'Pool'},Domain:`studiostack-prod-${account}`,ManagedLoginVersion:1}},
 },Outputs:{UserPoolId:{Value:{Ref:'Pool'}},AppClientId:{Value:{Ref:'Client'}},Issuer:{Value:{'Fn::Join':['',[`https://cognito-idp.${region}.amazonaws.com/`,{Ref:'Pool'}]]}},Domain:{Value:`https://studiostack-prod-${account}.auth.${region}.amazoncognito.com`}}}
}
