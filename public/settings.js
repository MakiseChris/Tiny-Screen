'use strict';
const $=id=>document.getElementById(id);
const names={clock:'时钟',codex:'Codex 额度',agy:'Antigravity 额度',weather:'天气',network:'电脑网速',quiet:'静默页',
  approval:'等待审批',choice:'等待选择',input:'等待回复',stale:'长时间无更新',working:'工作中',done:'已完成',error:'运行异常'};
const notes={clock:'时间、日期与星期',codex:'订阅剩余与重置时间',network:'上下行速度与下载趋势',quiet:'按主题显示黑屏或休眠状态'};
const icons={
  clock:'<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
  codex:'<rect x="3" y="4" width="18" height="16" rx="4"/><path d="m7 9 3 3-3 3m6 0h4"/>',
  agy:'<path d="M3 19 12 4l9 15-9-5z"/>',
  weather:'<path d="M7 19a4 4 0 0 1-1-8 6 6 0 0 1 11.7.5A3.8 3.8 0 0 1 17 19Z"/>',
  network:'<path d="M3 6h18M3 18h18M4 13h4l3-4 3 6 3-4h3"/>',
  quiet:'<path d="M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11Z"/>'
};
let state,draft,profiles=[],tab='pages',page='clock',dirty=false,busy=false,sequence=0,toastTimer;
function toast(text) {
  clearTimeout(toastTimer);
  $('toast').textContent=text;
  $('toast').hidden=false;
  toastTimer=setTimeout(()=>$('toast').hidden=true,3600);
}
async function api(route,data) {
  const binary=data instanceof File;
  const response=await fetch('/manage/'+route,data===undefined?{}:{
    method:'POST',headers:{'X-TinyScreen':'settings','Content-Type':binary?'application/octet-stream':'application/json'},
    body:binary?data:JSON.stringify(data)
  });
  if (!response.ok) throw Error((await response.json().catch(()=>null))?.error||'无法连接本机服务');
  return route==='preview'?response.blob():response.json();
}
function node(tag,parent,cls='',text='') {
  const el=document.createElement(tag);
  el.className=cls;
  el.textContent=text;
  parent.append(el);
  return el;
}
function button(parent,label,desc,fn) {
  const b=node('button',parent,'',label);
  b.type='button';b.title=desc;b.setAttribute('aria-label',desc);b.onclick=fn;
  return b;
}
function input(parent,obj,key,type,label,min,max) {
  const el=node('input',parent);
  el.type=type;
  el.setAttribute('aria-label',label);
  if(type==='checkbox') el.checked=obj[key];
  else el.value=obj[key];
  if(min!=null) el.min=min;
  if(max!=null) el.max=max;
  if(type==='text'||type==='number') el.required=true;
  el.oninput=()=>{
    obj[key]=type==='checkbox'?el.checked:['range','number'].includes(type)?el.valueAsNumber:el.value;
  };
  return el;
}
function moveButtons(parent,list,i,redraw) {
  const tools=node('div',parent,'tools');
  for(const offset of [-1,1]) {
    const j=i+offset;
    const b=button(tools,offset<0?'↑':'↓',offset<0?'上移':'下移',()=>{
      [list[i],list[j]]=[list[j],list[i]];
      redraw();
    });
    b.disabled=j<0 || j>=list.length;
  }
}
function choices() {
  if(tab==='display') return Object.keys(names).filter(k=>Object.hasOwn(draft.labels,k)).map(id=>({id,title:names[id]}));
  return [...draft.pages.map(p=>p.id),...Object.keys(draft.labels)].map(id=>({id,title:names[id]}));
}
function select(id) {
  page=id;
  $('workPreview').textContent=id==='working'?'预览时钟':'预览工作页';
  const items=choices();
  const i=items.findIndex(o=>o.id===id);
  const demo=id==='working'||(!draft.labels[id]&&(!state.sources[id]||(id==='weather'&&draft.city!==state.config.city)));
  $('title').textContent=(items[i]?.title||names[id])+(demo?' · 示例':'');
  $('dots').replaceChildren();
  items.forEach((_,j)=>node('i',$('dots'),i===j?'active':''));
  document.querySelectorAll('.row').forEach(el=>el.classList.toggle('current',el.dataset.page===page));
  preview();
}
function next(offset) {
  const items=choices();
  const index=items.findIndex(o=>o.id===page);
  const item=items[(index+offset+items.length)%items.length];
  select(item.id);
}
$('next').onclick=()=>next(1);
$('back').onclick=()=>next(-1);
$('workPreview').onclick=()=>select(page==='working'?'clock':'working');
let pendingFrame=false;
async function preview() {
  if (!draft || document.hidden) return;
  pendingFrame=true;
  const current=++sequence;
  try {
    const blob=await api('preview',{page,config:draft});
    if (current!==sequence) return;
    URL.revokeObjectURL($('preview').src);
    $('preview').src=URL.createObjectURL(blob);
  } catch { /* Keep the last valid frame while a field is being edited. */ }
  finally { if(current===sequence)pendingFrame=false; }
}
function notesUpdate() {
  const styleName=(state.clockStyles||[]).find(s=>s.id===(draft.clockStyle||'pulse'))?.name;
  for(const {id} of draft.pages) {
    const el=$('source-'+id);
    const source=state.sources[id];
    el.textContent=state.errors[id] || (id==='weather'?draft.city:id==='clock'&&styleName?styleName+' · '+notes.clock:notes[id] || 'Gemini · 附 Claude / GPT');
    if(!source && !state.errors[id]) el.textContent+=' · 等待数据';
  }
}
function playlist() {
  const parent=$('playlist');
  parent.replaceChildren();
  draft.pages.forEach((item,i)=>{
    const {id}=item;
    const row=node('div',parent,'row');
    row.dataset.page=id;
    const pick=button(row,'','预览 '+names[id],()=>{
      select(id);
    });
    pick.className='pick';
    node('span',pick,'icon '+id).innerHTML='<svg viewBox="0 0 24 24">'+icons[id]+'</svg>';
    const title=node('span',pick);
    node('b',title,'',names[id]);node('small',title).id='source-'+id;
    moveButtons(row,draft.pages,i,playlist);
    const duration=node('label',row,'inline');
    input(duration,item,'seconds','number',names[id]+'停留秒数',3,120);
    duration.append('秒');
    input(row,item,'enabled','checkbox','启用'+names[id]);
  });
  notesUpdate();
  select(page);
}
function clockStylePicker() {
  const parent=$('clockStyles');
  parent.replaceChildren();
  $('clockHint').hidden=!state.clockStyles?.length;
  if(!state.clockStyles?.length) {
    parent.textContent='当前服务不支持切换时钟样式，请重启 TinyScreen 服务后刷新页面。';
    return;
  }
  for(const item of state.clockStyles) {
    const b=button(parent,item.name,'选择时钟样式 '+item.name,()=>{
      draft.clockStyle=item.id;
      for(const option of parent.children) option.setAttribute('aria-pressed',String(option===b));
      notesUpdate();
      select(page);
    });
    b.className='styleOption';
    b.setAttribute('aria-pressed',String(item.id===draft.clockStyle));
  }
}
function editor() {
  $('city').value=draft.city;
  $('city').oninput=()=>{draft.city=$('city').value;notesUpdate();};
  for(const id of ['alerts','brightness','phrases']) $(id).replaceChildren();
  clockStylePicker();
  playlist();
  for(const [k,label,col] of [['warn','橙色提醒','#ed9741'],['danger','红色提醒','#e44856']]) {
    const row=node('label',$('alerts'),'field');
    const text=node('span',row);
    node('i',text,'bullet').style.background=col;
    text.append(label);
    const control=node('span',row,'inline','低于');
    input(control,draft,k,'number',label,1,100);
    control.append('%');
  }
  const slider=(key,label)=>{
    const row=node('label',$('brightness'),'field',label);
    const range=input(row,draft,key,'range',label,5,100);
    const output=node('output',row,'',draft[key]+'%');
    range.addEventListener('input',()=>output.value=range.value+'%');
  };
  slider('brightness','日间亮度');
  input(node('label',$('brightness'),'field','夜间自动调暗'),draft,'night','checkbox','夜间自动调暗');
  const hours=node('span',node('div',$('brightness'),'field','夜间时段'),'inline');
  input(hours,draft,'from','number','开始小时',0,23); hours.append('时 至');
  input(hours,draft,'to','number','结束小时',0,23); hours.append('时');
  slider('dim','夜间亮度');
  for(const key of Object.keys(draft.labels)) {
    const field=input(node('label',$('phrases'),'field',names[key]),draft.labels,key,'text',names[key]);
    field.maxLength=20;
    field.onfocus=()=>select(key);
  }
}
function netEditor() {
  $('profiles').replaceChildren();
  const changed=()=>{dirty=true;netEditor();};
  profiles.forEach((p,i)=>{
    const card=node('div',$('profiles'),'card net');
    const head=node('div',card,'nethead');
    const title=node('b',head,'','网络 '+(i+1));
    if (p.ssid===state.device?.active) node('span',title,'','当前连接');
    moveButtons(head,profiles,i,changed);
    button(head,'移除','移除网络',()=>{profiles.splice(i,1);changed();}).disabled=profiles.length===1;
    const ssid=input(node('label',card,'','Wi-Fi 名称'),p,'ssid','text','Wi-Fi 名称');
    ssid.maxLength=32;ssid.autocomplete='off';
    const key=input(node('label',card,'','Wi-Fi 密码'),p,'key','password','Wi-Fi 密码');
    key.placeholder='已保存的网络留空沿用原密码';key.autocomplete='new-password';key.maxLength=64;
    const server=input(node('label',card,'','钩子服务 IP 与端口'),p,'server','text','钩子服务 IP 与端口');
    server.placeholder='192.168.1.10:8765';
    ssid.onchange=()=>{if(p.ssid!==state.device?.active) title.querySelector('span')?.remove();};
  });
  $('add').disabled=profiles.length>=5;
}
function resetNetworks() {
  profiles=(state.device?.profiles||[]).map(p=>({...p,key:''}));
  dirty=false;
  netEditor();
}
$('add').onclick=()=>{
  profiles.push({ssid:'',key:'',server:state.addresses[0]||profiles[0]?.server||''});
  dirty=true;
  netEditor();
  $('profiles').lastChild.querySelector('input').focus();
};
$('discard').onclick=resetNetworks;
$('networks').oninput=()=>dirty=true;
$('networks').onsubmit=async e=>{
  e.preventDefault();
  if (busy) return;
  busy=true;
  const b=e.currentTarget.querySelector('.primary');
  b.disabled=true;
  try {
    await api('networks',{profiles});
    dirty=false;
    profiles=[];
    netEditor();
    toast('小屏已确认保存，正在重启并重新连接');
    await refresh();
  } catch(err) { toast(err.message); }
  finally {busy=false;b.disabled=false;}
};
let debounce;
$('settings').oninput=()=>{clearTimeout(debounce);debounce=setTimeout(preview,180);};
$('settings').onsubmit=async e=>{
  e.preventDefault();
  try {await api('config',draft);toast('显示设置已保存');await refresh();preview();}
  catch(err) {toast(err.message);}
};
$('reset').onclick=()=>{draft=structuredClone(state.defaults);editor();toast('已恢复默认值，保存后生效');};
document.querySelectorAll('nav button').forEach(b=>b.onclick=()=>{
  if (!draft) return;
  tab=b.dataset.tab;
  history.replaceState(null,'','#'+tab);
  document.querySelectorAll('nav button').forEach(el=>el.classList.toggle('on',el===b));
  for (const id of ['pages','display','wifi']) $(id).hidden=id!==tab;
  $('settings').hidden=tab==='wifi';
  select(tab==='display'?'approval':'clock');
});
let updating=false;
const otaFile=$('otaFile');
function updateControls(){
  const busy=updating || !!state?.update;
  const file=otaFile.files[0];
  const invalid=file && (!/\.bin$/i.test(file.name) || file.size<4120 || file.size>1048576);
  $('otaPick').disabled=$('otaReset').disabled=busy;
  $('otaReset').hidden=!file;
  $('ota').disabled=busy || !state?.device?.firmware || !!invalid;
  $('ota').textContent=file?'安装所选固件':'安装本机固件';
  $('otaName').textContent=file?file.name+' · '+(file.size/1024).toFixed(1)+' KiB'+
    (invalid?' · 请选择有效的 .bin 文件，最大 1 MiB':''):'';
}
$('otaPick').onclick=()=>otaFile.click();
otaFile.onchange=()=>{ $('otaResult').textContent=''; updateControls(); };
$('otaReset').onclick=()=>{ otaFile.value=''; otaFile.onchange(); };
$('ota').onclick=async()=>{
  const file=otaFile.files[0];
  if(!confirm('安装「'+(file?file.name:'本机已编译的固件')+'」并重启小屏？请保持供电和 Wi-Fi 连接。')) return;
  updating=true;
  updateControls();
  $('otaResult').textContent='正在检查固件…';
  const timer=setInterval(refresh,1000);
  try { $('otaResult').textContent=(await (file?api('ota/file',file):api('ota',{}))).message; }
  catch(e){ $('otaResult').textContent=e.message; }
  finally { clearInterval(timer); updating=false; refresh(); }
};
async function refresh() {
  try {
    const prev=state;
    state=await api('state');
    const {device,addresses}=state;
    updateControls();
    $('otaInfo').textContent=state.update
      ? (state.update.percent===100?'正在重启并验证固件…':'正在写入 '+state.update.percent+'%，请保持供电')
      : device?.firmware?'当前版本 '+device.firmware+' · 更新期间请保持供电'
      :'需连接支持无线更新的小屏（4.2 或更高版本）。旧版首次升级需使用 USB 数据线。';
    $('ip').textContent=device?.ip||'—';
    $('light').textContent=state.brightness+'%';
    $('connection').classList.toggle('live',!!device);
    $('connection').textContent=device?'小屏在线':state.linkState==='unstable'?'连接不稳':
      state.linkState==='poll'?'HTTP 轮询':state.screenIp?'在线 · 未配对':'小屏未连接';
    $('networks').hidden=!device;
    $('deviceNotice').textContent=device?'':state.linkState==='poll'?'小屏正在轮询，等待推送恢复。':
      state.linkState==='unstable'?'小屏上报中断，正在检查连接。':'请等待小屏连接本机服务。';
    $('addresses').replaceChildren('本机服务地址  ');
    node('b',$('addresses'),'',addresses[0]||'暂未检测到');
    if(!draft) {
      draft=structuredClone(state.config);
      editor();
      if (['#display','#wifi'].includes(location.hash))
        document.querySelector('[data-tab="'+location.hash.slice(1)+'"]').click();
    }
    if(prev && JSON.stringify(prev.clockStyles)!==JSON.stringify(state.clockStyles)) {
      draft.clockStyle=state.config.clockStyle;
      clockStylePicker();
    }
    if(!dirty && (!profiles.length || JSON.stringify(prev?.device)!==JSON.stringify(device))) resetNetworks();
    notesUpdate();
    if(prev && JSON.stringify(prev.sources.agy)!==JSON.stringify(state.sources.agy)) select(page);
  } catch {
    $('connection').classList.remove('live');
    $('connection').textContent='服务离线';
    if (!state) toast('请用本机 localhost 打开设置');
  }
}
refresh();
setInterval(refresh,3000);
let lastPreview=0;
setInterval(()=>{
  const period=draft?.labels[page]?160:page==='clock'?250:1000;
  if(!document.hidden && !pendingFrame && Date.now()-lastPreview>=period){
    lastPreview=Date.now();
    preview();
  }
},80);
