// Floating local time keeps the reminder at 10:00 in the user's calendar.
export function photoCalendar(id:string, name:string, day:string, ru:boolean, now=new Date()) {
  const date=day.replace(/-/g,"");
  const title=name.replace(/[\r\n]/g," ").replace(/([\\,;])/g,"\\$1");
  return ["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//My Plants//Photo//EN","BEGIN:VEVENT",
    "UID:"+id.replace(/[^a-zA-Z0-9-]/g,"")+"-"+date+"@my-plants-ai.vercel.app",
    "DTSTAMP:"+now.toISOString().replace(/[-:]/g,"").split(".")[0]+"Z",
    "DTSTART:"+date+"T100000","DTEND:"+date+"T101000",
    "SUMMARY:"+(ru?"Добавить фото — ":"Add photo — ")+title,
    "BEGIN:VALARM","TRIGGER:PT0S","ACTION:DISPLAY","DESCRIPTION:"+title,
    "END:VALARM","END:VEVENT","END:VCALENDAR",""].join("\r\n");
}
