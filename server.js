// Banya Sophie - zero-dependency server (Node 18+)
const http=require("http"),fs=require("fs"),path=require("path"),crypto=require("crypto");
const PORT=process.env.PORT||3000, GCID=process.env.GOOGLE_CLIENT_ID||"", EMAILS=(process.env.ADMIN_EMAILS||"").toLowerCase().split(",").map(x=>x.trim()).filter(Boolean),
 PASS=process.env.ADMIN_PASSWORD||(GCID?null:"banya1234");
const DATA=process.env.DATA_DIR||path.join(__dirname,"data"), UP=path.join(DATA,"uploads"), DB=path.join(DATA,"db.json");
fs.mkdirSync(UP,{recursive:true});
let db={products:[],settings:{wa:""}};
try{db=JSON.parse(fs.readFileSync(DB,"utf8"))}catch(e){}
const save=()=>{fs.writeFileSync(DB+".tmp",JSON.stringify(db));fs.renameSync(DB+".tmp",DB)};
const sessions=new Map(), fails=new Map();
const MIME={".html":"text/html;charset=utf-8",".js":"text/javascript",".css":"text/css",".jpg":"image/jpeg",".png":"image/png",".webp":"image/webp",".svg":"image/svg+xml"};
const send=(r,c,o,h={})=>{r.writeHead(c,{"Content-Type":"application/json",...h});r.end(JSON.stringify(o))};
const cookie=q=>Object.fromEntries((q.headers.cookie||"").split(";").map(s=>s.trim().split("=")).filter(a=>a[0]));
const isAdmin=q=>{const t=cookie(q).bs;const e=t&&sessions.get(t);return !!e&&e>Date.now()};
const body=(q,max=15e6)=>new Promise((ok,no)=>{let n=0,b=[];q.on("data",c=>{n+=c.length;if(n>max){no(new Error("big"));q.destroy()}else b.push(c)});q.on("end",()=>{try{ok(JSON.parse(Buffer.concat(b)||"{}"))}catch(e){no(e)}});});
const clean=d=>({name:String(d.name||"").slice(0,120),desc:String(d.desc||"").slice(0,3000),price:Math.max(0,+d.price||0),cat:String(d.cat||"שונות").slice(0,30),images:(Array.isArray(d.images)?d.images:[]).filter(x=>/^[a-f0-9]{32}\.(jpg|png|webp)$/.test(x)).slice(0,10)});
function serve(r,res,file,root){
 const f=path.normalize(path.join(root,file));
 if(!f.startsWith(root)||!fs.existsSync(f)||fs.statSync(f).isDirectory()){res.writeHead(404);return res.end("Not found")}
 res.writeHead(200,{"Content-Type":MIME[path.extname(f)]||"application/octet-stream","Cache-Control":root===UP?"public,max-age=31536000":"no-cache"});fs.createReadStream(f).pipe(res);
}
http.createServer(async(q,s)=>{
 const u=new URL(q.url,"http://x"),p=u.pathname;
 try{
  if(p==="/api/products"&&q.method==="GET")return send(s,200,db.products);
  if(p==="/api/settings"&&q.method==="GET")return send(s,200,db.settings);
  if(p==="/api/me")return send(s,200,{admin:isAdmin(q)});
  if(p==="/api/config")return send(s,200,{gid:GCID,pw:!!PASS});
  if(p==="/api/google"&&q.method==="POST"){
   const {credential}=await body(q,1e4);
   const r=await fetch("https://oauth2.googleapis.com/tokeninfo?id_token="+encodeURIComponent(String(credential||"")));
   const t=await r.json().catch(()=>({}));
   if(!r.ok||t.aud!==GCID||String(t.email_verified)!=="true"||!EMAILS.includes(String(t.email).toLowerCase()))return send(s,403,{error:"החשבון הזה לא מורשה לנהל את האתר"});
   const k=crypto.randomBytes(24).toString("hex");sessions.set(k,Date.now()+864e5*7);
   return send(s,200,{ok:true},{"Set-Cookie":`bs=${k}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800${q.headers["x-forwarded-proto"]==="https"?"; Secure":""}`});
  }
  if(p==="/api/login"&&q.method==="POST"){
   const ip=q.socket.remoteAddress,f=fails.get(ip)||{n:0,t:0};
   if(f.n>=5&&Date.now()-f.t<9e5)return send(s,429,{error:"יותר מדי ניסיונות, נסו שוב בעוד 15 דקות"});
   const {password}=await body(q,1e4),a=Buffer.from(String(password||"")),b=Buffer.from(PASS||"");
   const ok=!!PASS&&a.length===b.length&&crypto.timingSafeEqual(a,b);
   if(!ok){fails.set(ip,{n:f.n+1,t:Date.now()});return send(s,401,{error:"סיסמה שגויה"})}
   fails.delete(ip);const t=crypto.randomBytes(24).toString("hex");sessions.set(t,Date.now()+864e5*7);
   return send(s,200,{ok:true},{"Set-Cookie":`bs=${t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800${q.headers["x-forwarded-proto"]==="https"?"; Secure":""}`});
  }
  if(p==="/api/logout"){sessions.delete(cookie(q).bs);return send(s,200,{ok:true},{"Set-Cookie":"bs=; Path=/; Max-Age=0"})}
  if(p.startsWith("/api/")){ // everything below requires admin
   if(!isAdmin(q))return send(s,401,{error:"אין הרשאה"});
   if(p==="/api/upload"&&q.method==="POST"){
    const {data}=await body(q),m=/^data:image\/(jpeg|png|webp);base64,(.+)$/.exec(data||"");
    if(!m)return send(s,400,{error:"קובץ לא תקין"});
    const id=crypto.randomBytes(16).toString("hex")+"."+(m[1]==="jpeg"?"jpg":m[1]);
    fs.writeFileSync(path.join(UP,id),Buffer.from(m[2],"base64"));return send(s,200,{id});
   }
   if(p==="/api/products"&&q.method==="POST"){const d={...clean(await body(q)),id:crypto.randomBytes(8).toString("hex"),ts:Date.now()};db.products.push(d);save();return send(s,200,d)}
   const m=/^\/api\/products\/(\w+)$/.exec(p);
   if(m){const i=db.products.findIndex(x=>x.id===m[1]);if(i<0)return send(s,404,{error:"לא נמצא"});
    if(q.method==="PUT"){db.products[i]={...db.products[i],...clean(await body(q))};save();return send(s,200,db.products[i])}
    if(q.method==="DELETE"){db.products[i].images.forEach(f=>fs.rm(path.join(UP,path.basename(f)),()=>{}));db.products.splice(i,1);save();return send(s,200,{ok:true})}}
   if(p==="/api/settings"&&q.method==="PUT"){db.settings={wa:String((await body(q,1e4)).wa||"").replace(/[^\d+]/g,"").slice(0,20)};save();return send(s,200,db.settings)}
   return send(s,404,{error:"not found"});
  }
  if(p.startsWith("/uploads/"))return serve(q,s,p.slice(9),UP);
  const PUB=fs.existsSync(path.join(__dirname,"public"))?path.join(__dirname,"public"):__dirname, f=p==="/"?"index.html":p.slice(1);
  if(PUB===__dirname&&f!=="index.html"){s.writeHead(404);return s.end("Not found")}
  return serve(q,s,f,PUB);
 }catch(e){send(s,400,{error:"בקשה לא תקינה"})}
}).listen(PORT,()=>console.log("Banya Sophie on http://localhost:"+PORT));
