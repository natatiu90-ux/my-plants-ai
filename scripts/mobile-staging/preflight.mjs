import {assertStaging} from './guard.mjs'
if(process.env.VERCEL_ENV==='preview'&&process.env.VERCEL_GIT_COMMIT_REF==='preview/mobile-care-p0'){
  const url=process.env.NEXT_PUBLIC_SUPABASE_URL
  if('MOBILE_STAGING_REF' in process.env||url&&url!=='https://lyzbqrpgjquerrbjdsty.supabase.co')assertStaging(process.env)
}
