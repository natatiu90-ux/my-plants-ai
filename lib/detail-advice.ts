// Display projection only. Neither mutate the signed turn nor persist a new diagnosis.
type Row = Record<string,unknown>
const row = (v:unknown):Row => v && typeof v === "object" && !Array.isArray(v) ? v as Row : {}
const strings = (v:unknown) => Array.isArray(v) ? v : []
export function detailAdvice(input:unknown, language:string, hasPair:boolean) {
  const a=row(input), p=row(a.photoComparison)
  const locale=language==="ru"?"ru":"en", ru=locale==="ru"
  const text=(x:unknown)=>{
    const value=typeof x==="string"?x:row(x)[locale]
    if(typeof value!=="string")return ""
    const t=value.trim().replace(/\s+/g," ")
    if(ru ? !/[а-яё]/i.test(t) : /[а-яё]/i.test(t))return ""
    return t
  }
  const first=(x:unknown)=>strings(x).map(text).find(Boolean)
  const base=ru?row(row(a.previewCare).base):{}
  const summary=text(base.summary)||text(a.summary)||first(a.visibleObservations)||null
  const compare=a.analysisMode==="plant_checkin"
  let keyTakeaway=summary, source="summary"
  if(compare){
    const uncertain=!hasPair||p.reliableComparison!==true||a.checkinResult==="unclear"||!!a.comparisonNotice
    if(uncertain){
      source="uncertain"
      keyTakeaway=text(a.comparisonNotice)||(ru?"По этим фото нельзя уверенно оценить изменения.":"These photos do not allow a reliable comparison.")
    }else{
      const observations=[["worsened",p.observationsWorsened],["added",p.observationsAdded],
        ["improved",p.observationsImproved]] as const
      const change=observations.find(([,items])=>strings(items).some(v=>typeof v==="string"&&v.trim()))
      const message=text(p.message)
      if(change){
        source=change[0]
        keyTakeaway=first(change[1])||message||(ru?"На новом фото заметны изменения.":"There are changes in the new photo.")
      }else{
        source="comparison"
        keyTakeaway=message||first(p.observationsUnchanged)||summary
      }
    }
  }
  const normalize=(s:string)=>s.toLowerCase().replace(/ё/g,"е").replace(/[^а-яa-z0-9]+/g," ").trim()
  const seen=new Set([keyTakeaway||"",text(base.now),...strings(a.careRightNow).map(x=>text(row(x).action))].map(normalize))
  const watch:string[]=[]
  for(const item of [base.watch,...strings(a.whatNotToDo)]){
    const value=text(item), k=normalize(value)
    if(k&&!seen.has(k)){seen.add(k);watch.push(value)}
  }
  return {version:1,locale,source,keyTakeaway,watch}
}

// Apply the same projection to a fresh or cached response, outside the cache.
export function adviceFields(result:unknown,locale:string,sources:string[],count:number){
  const analysis=row(result).analysis
  if(!analysis)return {}
  const paired=sources.length===count&&sources.includes("comparison_baseline")&&
    sources.some(s=>["gallery","camera","local"].includes(s))
  return {detailAdvice:detailAdvice(analysis,locale,paired)}
}

// Older records, language switches and a more recent uncertainty notice keep their original UI.
export function adviceForCard(input:unknown,locale:string){
  const raw=row(input), advice=row(raw.detailAdvice)
  if(raw.comparisonNotice||advice.version!==1||advice.locale!==locale||
     typeof advice.keyTakeaway!=="string"||!advice.keyTakeaway.trim()||
     !["worsened","improved","added","comparison","uncertain"].includes(String(advice.source)))return null
  if(advice.source!=="uncertain"&&(raw.checkinResult==="unclear"||row(raw.photoComparison).reliableComparison!==true))return null
  return {keyTakeaway:advice.keyTakeaway,watch:strings(advice.watch).filter((s):s is string=>typeof s==="string"&&!!s.trim())}
}
