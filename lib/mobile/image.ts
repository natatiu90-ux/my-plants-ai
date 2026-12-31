import sharp from "sharp"

export async function jpeg(file:File){
  if(!["image/jpeg","image/png","image/webp","image/heic","image/heif"].includes(file.type))return null
  try{
    const input=Buffer.from(await file.arrayBuffer())
    const meta=await sharp(input,{limitInputPixels:50000000}).metadata()
    const mime=meta.format==="heif"?["image/heic","image/heif"]:["image/"+meta.format]
    if(!["jpeg","png","webp","heif"].includes(meta.format??"")||!mime.includes(file.type)||(meta.pages??1)>1)return null
    for(const size of [1440,960]){
      const bytes=await sharp(input,{limitInputPixels:50000000}).rotate()
        .resize({width:size,height:size,fit:"inside",withoutEnlargement:true})
        .jpeg({quality:82}).toBuffer()
      if(bytes.length<=1048576)return new Blob([new Uint8Array(bytes)],{type:"image/jpeg"})
    }
  }catch{ /* Ask the client to export JPEG on unsupported codecs. */ }
  return null
}
