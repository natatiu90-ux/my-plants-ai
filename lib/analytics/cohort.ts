import {createHash} from "node:crypto"

// Fixed list from the QA audit. Names and species are not access controls.
const qa=new Set([
  "014bd9d2436eaa068b1f6e40cbb15033cbb8d13532845aa64e97eb24025641e2",
  "155c4b85e24c1da11b6dcab3d2804727825b0e351180f3eefde99fedcb86c4ca",
  "2f05b074e58a72f88b3b82b8f6b8991b42e78b398908d798467bd1dc04ea2999",
  "3f7a918d60f03e90dc6501b11616c2e8b1cb8e9e127352f9536cbe3c21693791",
  "79118633cd946d55208b2e55d2dcdf7045059c874f6fa1262eeea9bd001e9c78",
  "79e5e743b5925f21b3e65c0ccb37025cfab4859fc723eae6d4ca38fdab62da44",
  "850363a93914a17bef0a3e82aca71f5403ff20b3ae7c0759bd8841c2ee9f77c8",
  "9e88a9172087e5a4b3efe00045022a6697080abb13622a4e44ff6632e369fed2",
  "accb33aa5fb0c722b22e1eccad05e88d2f68d649bd1fb3f9707d3b48ddf95e7d",
  "ef8c2fd488ff5cab2bfb3fbad807a909e0909c426b29c3b65e45c79da7397876",
  "fd0472430705d946c630c935503996d76f373f0454b42f53dba1c234376ce490",
])
export function legacyTest(id:string){
  return qa.has(createHash("sha256").update("mobile-qa-v1:"+id).digest("hex"))
}
