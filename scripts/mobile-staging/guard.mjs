import {pathToFileURL} from 'node:url'
const production='lyzbqrpgjquerrbjdsty'
export function assertStaging(env){
  const ref=env.MOBILE_STAGING_REF
  if(env.VERCEL_ENV!=='preview'||env.VERCEL_GIT_COMMIT_REF!=='preview/mobile-care-p0')throw Error('Incorrect deployment target')
  if(!/^[a-z]{20}$/.test(ref??'')||ref===production||ref==='ljlfxjarbitxkjsfclid')throw Error('Dedicated staging project required')
  if(env.NEXT_PUBLIC_SUPABASE_URL!=='https://'+ref+'.supabase.co')throw Error('Inconsistent project URL')
  for(const [role,key] of [['anon',env.NEXT_PUBLIC_SUPABASE_ANON_KEY],['service_role',env.SUPABASE_SERVICE_ROLE_KEY]]){
    if(!key)throw Error('Missing Supabase key')
    if(key.startsWith(role==='anon'?'sb_publishable_':'sb_secret_'))continue
    let claims
    try{claims=JSON.parse(Buffer.from(key.split('.')[1],'base64url').toString())}catch{throw Error('Unexpected key type')}
    if(claims?.ref!==ref||claims?.role!==role)throw Error('Supabase key scope mismatch')
  }
}
// Offline configuration check only. Opaque keys must also be verified on the staging server.
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)assertStaging(process.env)
