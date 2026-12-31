import test from 'node:test'
import assert from 'node:assert/strict'
import {assertStaging} from './guard.mjs'
const ref='a'.repeat(20)
const fake=role=>'test.'+Buffer.from(JSON.stringify({role,ref})).toString('base64url')+'.fixture'
const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'preview/mobile-care-p0',MOBILE_STAGING_REF:ref,
 NEXT_PUBLIC_SUPABASE_URL:'https://'+ref+'.supabase.co',NEXT_PUBLIC_SUPABASE_ANON_KEY:fake('anon'),SUPABASE_SERVICE_ROLE_KEY:fake('service_role')}
test('staging only',()=>assert.doesNotThrow(()=>assertStaging(env)))
for(const [key,value] of Object.entries({VERCEL_ENV:'production',VERCEL_GIT_COMMIT_REF:'main',MOBILE_STAGING_REF:'lyzbqrpgjquerrbjdsty',NEXT_PUBLIC_SUPABASE_URL:'https://lyzbqrpgjquerrbjdsty.supabase.co',NEXT_PUBLIC_SUPABASE_ANON_KEY:fake('service_role'),SUPABASE_SERVICE_ROLE_KEY:''})){
 test('reject invalid '+key,()=>assert.throws(()=>assertStaging({...env,[key]:value})))
}
