import {Amplify} from '@aws-amplify/core'
import {signIn,confirmSignIn,signUp,confirmSignUp,resendSignUpCode,resetPassword,confirmResetPassword,fetchAuthSession,signOut as amplifySignOut,type SignInOutput} from '@aws-amplify/auth'
import {cognitoUserPoolsTokenProvider} from '@aws-amplify/auth/cognito'
import {volatileAuthStorage} from './volatileStorage'
import {acceptPasswordTokens,authConfiguration,type AuthConfig,type SignedInUser} from './cognito'
let configured=''
function configure(config:AuthConfig){const key=`${config.issuer}:${config.clientId}`;if(configured===key)return;const auth={Cognito:{userPoolId:config.issuer.split('/').at(-1)!,userPoolClientId:config.clientId}};cognitoUserPoolsTokenProvider.setKeyValueStorage(volatileAuthStorage);cognitoUserPoolsTokenProvider.setAuthConfig(auth);Amplify.configure({Auth:auth},{Auth:{tokenProvider:cognitoUserPoolsTokenProvider}});configured=key}
let restoring:Promise<SignedInUser|null>|undefined
let signingOut=false
export async function restorePasswordSession(config=authConfiguration(),forceRefresh=false,expectedSubject?:string){
 if(signingOut)return null
 if(restoring)return restoring
 configure(config)
 restoring=(async()=>{const {tokens}=await fetchAuthSession(forceRefresh?{forceRefresh:true}:undefined);if(!tokens?.accessToken||!tokens.idToken)return null;return acceptPasswordTokens(tokens.accessToken.toString(),tokens.idToken.toString(),config,...(expectedSubject?[expectedSubject]:[]))})()
 try{return await restoring}finally{restoring=undefined}
}
export async function signOutPasswordSession(config=authConfiguration()){
 signingOut=true
 try{await restoring?.catch(()=>null);configure(config);await amplifySignOut()}finally{signingOut=false}
}
export type PasswordStep={step:'new-password'}|{step:'reset-password'}|{step:'confirm-sign-up'}|{step:'done';user:SignedInUser}
async function result(output:SignInOutput,config:AuthConfig):Promise<PasswordStep>{
  if(output.isSignedIn){const {tokens}=await fetchAuthSession();if(!tokens?.accessToken||!tokens.idToken)throw new Error('Invalid sign-in response');return {step:'done',user:await acceptPasswordTokens(tokens.accessToken.toString(),tokens.idToken.toString(),config)}}
  if(output.nextStep.signInStep==='CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED')return {step:'new-password'}
  if(output.nextStep.signInStep==='RESET_PASSWORD')return {step:'reset-password'}
  if(output.nextStep.signInStep==='CONFIRM_SIGN_UP')return {step:'confirm-sign-up'}
  throw new Error('This account requires an additional sign-in step. Contact your administrator.')
}
export async function passwordSignIn(email:string,password:string,config=authConfiguration()){configure(config);return result(await signIn({username:email.trim().toLowerCase(),password,options:{authFlowType:'USER_SRP_AUTH'}}),config)}
export async function createAccount(email:string,password:string,config=authConfiguration()){
  configure(config)
  const username=email.trim().toLowerCase()
  const output=await signUp({username,password,options:{userAttributes:{email:username}}})
  if(output.nextStep.signUpStep==='CONFIRM_SIGN_UP'&&output.nextStep.codeDeliveryDetails.deliveryMedium!=='EMAIL')throw new Error('Email verification is unavailable')
  return output.isSignUpComplete
}
export async function confirmAccount(email:string,code:string,config=authConfiguration()){
  configure(config)
  const output=await confirmSignUp({username:email.trim().toLowerCase(),confirmationCode:code.trim()})
  if(!output.isSignUpComplete)throw new Error('Account verification did not complete')
}
export async function resendAccountCode(email:string,config=authConfiguration()){
  configure(config)
  const output=await resendSignUpCode({username:email.trim().toLowerCase()})
  if(output.deliveryMedium!=='EMAIL')throw new Error('Email verification is unavailable')
}
export async function invitationPassword(password:string,config=authConfiguration()){configure(config);return result(await confirmSignIn({challengeResponse:password}),config)}
export async function requestPasswordReset(email:string,config=authConfiguration()){configure(config);const output=await resetPassword({username:email.trim().toLowerCase()});if(output.nextStep.resetPasswordStep==='CONFIRM_RESET_PASSWORD_WITH_CODE'&&output.nextStep.codeDeliveryDetails.deliveryMedium!=='EMAIL')throw new Error('Email recovery is unavailable. Check your email address or contact your administrator.');return output}
export async function confirmPasswordReset(email:string,code:string,newPassword:string,config=authConfiguration()){configure(config);await confirmResetPassword({username:email.trim().toLowerCase(),confirmationCode:code.trim(),newPassword})}
export const passwordRules=(value:string)=>value.length>=8&&/[A-Z]/.test(value)&&/[^A-Za-z0-9\s]/.test(value)
export function passwordError(error:unknown){const name=(error as {name?:string})?.name;if(['NotAuthorizedException','UserNotFoundException'].includes(name??''))return 'Email or password is incorrect.';if(['CodeMismatchException','ExpiredCodeException'].includes(name??''))return 'The code is invalid or expired. Request a new code.';if(name==='UsernameExistsException')return 'An account already exists for this email. Sign in, or use Forgot password to reset it.';if(name==='InvalidPasswordException')return 'Use at least 8 characters, one uppercase letter and one special character.';if(['LimitExceededException','TooManyRequestsException'].includes(name??''))return 'Too many attempts. Wait a few minutes and try again.';return 'Authentication is temporarily unavailable. Check your email and try again.'}
