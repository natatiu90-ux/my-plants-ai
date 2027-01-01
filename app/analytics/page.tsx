"use client"
import {useEffect,useState} from "react"
import Link from "next/link"
import {supabase} from "@/lib/supabase/client"
import {optIn} from "@/lib/analytics/client"

const scope=process.env.NEXT_PUBLIC_ANALYTICS_SCOPE
const live=scope==="preview"||scope==="production"
const label=scope==="production"?"Основной сайт":"Preview"
type Report={enabled:boolean;since:string;region?:string;exporting?:boolean;product?:boolean
 ai:{requests:number;providerResponses:number;cacheHits:number;knownCostUsd:number|null;estimatedTotalUsd:number|null
   pending:number;success:number;unsuccessful:number;p95Ms:number|null;unconfirmedCalls:number;unknownCost:number
   product:{steps:number[];homes:number;sessions:number;tasks:number;manual:number}}
 care:{plantsAdded:number;directWaterings:number;soilChecks:number;unsureChecks:number;photoChecks:number}}
const labels=["Начали добавление","Подтвердили фото","Запросили анализ","Увидели результат","Сохранили с AI"]
const money=(n:number|null)=>n===null?"Нет оценки":n.toLocaleString("ru-RU",{style:"currency",currency:"USD",maximumFractionDigits:8})
const panel="rounded-[28px] bg-white p-6 shadow-sm space-y-4"
const action="rounded-2xl bg-[#246a49] px-5 py-3 font-bold text-white disabled:opacity-50"
function Stats({title,items}:{title:string;items:[string,string|number][]}){
 return <section className={panel}><h2 className="font-rounded text-xl font-extrabold">{title}</h2>
 <dl>{items.map(([k,v])=><div key={k} className="flex items-center justify-between gap-4 border-t border-stone-100 py-3"><dt>{k}</dt><dd className="font-bold tabular-nums text-[#246a49]">{v}</dd></div>)}</dl></section>
}
export default function ReportPage(){
 const [r,set]=useState<Report|null>(null),[busy,lock]=useState(false),[error,fail]=useState(false),[send,choose]=useState(false)
 const [confirm,ask]=useState(false)
 async function load(method="GET",external=false){
   lock(true);fail(false)
   try{
    const session=(await supabase?.auth.getSession())?.data.session
    if(!session)throw Error()
    const headers={Authorization:"Bearer "+session.access_token,"Content-Type":"application/json"}
    if(method==="DELETE")optIn(null)
    if(method!=="GET"){
      const result=await fetch("/api/analytics",{method,headers,body:method==="POST"?JSON.stringify({version:2,consent:true,posthog:external}):undefined})
      if(!result.ok)throw Error()
    }
    const result=await fetch("/api/analytics",{headers,cache:"no-store"})
    if(!result.ok)throw Error()
    const report:Report=await result.json()
    if((await supabase?.auth.getSession())?.data.session?.user.id!==session.user.id)throw Error()
    optIn(report.product?session.user.id:null)
    set(report);ask(false);choose(false)
   }catch{fail(true);set(null)}finally{lock(false)}
 }
 useEffect(()=>{
   if(!live)return
   void load()
   const sub=supabase?.auth.onAuthStateChange((event,session)=>{
     if(event==="SIGNED_OUT"||event==="SIGNED_IN"||!session){set(null);ask(false);choose(false)}
     if(event==="SIGNED_IN")setTimeout(()=>void load(),0)
   })
   return ()=>sub?.data.subscription.unsubscribe()
 },[])
 if(!live)return null
 const a=r?.ai,p=a?.product,c=r?.care
 return <main className="mx-auto max-w-3xl space-y-5 px-5 py-10 text-[#29382f]">
 <div className="flex items-center justify-between"><Link href="/" className="font-bold text-[#246a49]">← Мои растения</Link><span className="rounded-full bg-[#e1efda] px-4 py-2 text-sm font-bold">{label}</span></div>
 <div className="flex flex-wrap items-center justify-between gap-3"><h1 className="font-rounded text-3xl font-extrabold">Моя аналитика</h1>
 <button className="font-bold text-[#246a49]" disabled={busy} onClick={()=>void load()}>{busy?"Загрузка…":"Обновить"}</button></div>
 {error&&<p role="alert">Запрос не выполнен. Проверь вход в аккаунт и обнови отчёт.</p>}
 {r&&!r.enabled&&<section className={panel}><h2 className="text-xl font-bold">Проверить путь от фото до сохранения</h2>
 <p>После включения мы будем сохранять события использования и расходы AI для этого аккаунта до удаления. Отчёт об уходе учитывает действия в общей базе с момента согласия.</p>
 <p>Фотографии, имена и тексты ответов в аналитику не входят. Отключить сбор и удалить статистику можно здесь.</p>
 {r.region?<label className="flex items-start gap-3"><input type="checkbox" className="mt-1" checked={send} onChange={e=>choose(e.target.checked)}/>Также отправлять будущие события и случайный идентификатор в PostHog ({r.region==="eu"?"ЕС":"США"}). Удаление здесь не удаляет копии в PostHog.</label>:<p className="text-sm text-stone-600">PostHog не подключён. Данные останутся в закрытом хранилище.</p>}
 <button disabled={busy} className={action} onClick={()=>void load("POST",send)}>Включить аналитику</button></section>}
 {r?.enabled&&a&&p&&c&&<>
 <p>С {new Date(r.since).toLocaleDateString("ru-RU")} · только мой аккаунт · {r.exporting?"передача в PostHog включена":"без передачи в PostHog"}</p>
 {r.product&&<section className={panel}><h2 className="font-rounded text-xl font-extrabold">Добавление растения</h2>
 <p className="text-sm text-stone-600">Попытки за весь период. На прохождение шагов даётся 24 часа.</p>
 {p.steps.map((n,i)=><div key={i}><div className="mb-1 flex justify-between gap-3"><span>{labels[i]}</span><b>{n} {p.steps[0]?"· "+Math.round(100*n/p.steps[0])+"%":""}</b></div>
 <div className="h-3 rounded-full bg-[#eef2eb]"><div className="h-full rounded-full bg-[#5b9966]" style={{width:(p.steps[0]?100*n/p.steps[0]:0)+"%"}}/></div></div>)}
 {!p.steps[0]&&<p>Пока нет попыток. Открой «Мои растения» в этом браузере. Сохранение и полив меняют данные растений.</p>}
 <p>Сохранено вручную за весь период · {p.manual}</p></section>}
 <div className="grid gap-5 md:grid-cols-2">
 <Stats title="AI-анализ" items={[["Запросы",a.requests],["Успешные",a.success],["Ошибки",a.unsuccessful],["В ожидании",a.pending],["Из кеша",a.cacheHits],["95% ответов за",a.p95Ms===null?"—":a.p95Ms+" мс"]]}/>
 <Stats title="Расходы GPT" items={[["Ответы модели",a.providerResponses],["Известная часть",money(a.knownCostUsd)],["Без цены",a.unknownCost],["Без подтверждения",a.unconfirmedCalls],["Оценка за период",money(a.estimatedTotalUsd)]]}/>
 <Stats title="Уход" items={[["Растений добавлено",c.plantsAdded],["Поливы",c.directWaterings],["Проверки почвы",c.soilChecks],["Не уверена",c.unsureChecks],["Фотопроверки",c.photoChecks]]}/>
 {r.product&&<Stats title="Активность в вебе" items={[["Сессии",p.sessions],["Просмотры главной",p.homes],["Открытия задач",p.tasks]]}/>}
 </div>
 <p className="text-sm text-stone-600">Расходы рассчитаны по записанным ответам модели. Новые события могут появиться с задержкой.</p>
 {confirm?<div className={panel}><p>Удалить статистику и отключить сбор? Растения и история ухода сохранятся. Уже отправленные события останутся в PostHog.</p><button disabled={busy} className="mr-6 font-bold text-red-800" onClick={()=>void load("DELETE")}>Удалить</button><button onClick={()=>ask(false)}>Отмена</button></div>:<button className="text-red-800" onClick={()=>ask(true)}>Отключить и удалить статистику</button>}
 </>}
 </main>
}
