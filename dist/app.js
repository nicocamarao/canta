import { ROOM_IDS, randomName } from './room-model.mjs';
import { config } from './config.js';
import { VoiceRoom } from './rtc.js?v=stage-1';
import { playbackTarget, shouldStart } from './playback-clock.mjs?v=3';
import { RoomAudio } from './room-audio.mjs?v=1';
const roomAudio=new RoomAudio();
document.addEventListener('pointerdown',()=>roomAudio.unlock().catch(()=>{}),{passive:true});
// Private browsing can disable one or both storage APIs. Keep the room usable.
function storage(kind){
 try {const db=window[kind];db.getItem('canta:name');return db;}
 catch {const data=new Map;return {getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,String(v)),removeItem:k=>data.delete(k),volatile:true};}
}
const localStorage=storage('localStorage'),sessionStorage=storage('sessionStorage')
const svgNS='http://www.w3.org/2000/svg'
function icon(name){
 const svg=document.createElementNS(svgNS,'svg'),use=document.createElementNS(svgNS,'use')
 svg.setAttribute('aria-hidden','true')
 use.setAttribute('href','#'+name)
 svg.append(use)
 return svg
}
for(let n=0;n<52;n++){
 const bar=document.createElementNS(svgNS,'rect')
 const size=10+Math.abs(Math.sin(n*.49)*Math.cos(n*.12))*108
 Object.entries({x:10+9*n,y:150-size/2,width:5,height:size,rx:3,fill:n<22?'#c59bff':'#ffb2e1',opacity:.4+.21*Math.sin(n*.83)}).forEach(([k,v])=>bar.setAttribute(k,v))
 bar.style.setProperty('--delay',-(n%11)*.26+'s')
 document.getElementById('visualizer').append(bar)
}
let joining=false,epoch=0
const uuidPattern='[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}',devicePattern=new RegExp(`^canta-${uuidPattern}$`,'i');
let deviceId=localStorage.getItem('canta:device');if(!devicePattern.test(deviceId||'')){deviceId=`canta-${crypto.randomUUID()}`;try{localStorage.setItem('canta:device',deviceId)}catch{}}
const $=elementId=>document.getElementById(elementId);let id=deviceId;sessionStorage.removeItem('canta:client');
const syntheticTest=new URLSearchParams(location.search).get('prueba')==='1';
let name=syntheticTest?'Prueba Codex':localStorage.getItem('canta:name')||sessionStorage.getItem('canta:name')||randomName();
let photo=syntheticTest?'':localStorage.getItem('canta:photo')||'';if(!syntheticTest)try{localStorage.setItem('canta:name',name)}catch{}
let client,lobby,uid,selected=null,states={},members=[],voice,ready=false,online=false,player,playerReady=false,apiReady=false,loaded=null,offset=0,suppressUntil=0,busy=false;
let recoveryTimer;
const activelySinging=()=>!!selected&&states[selected]?.singer_client===id&&states[selected]?.phase==='playing'&&playerReady&&player?.getPlayerState?.()!==0;
const expiredError=error=>/jwt|token|session|expired|expir|vencid/i.test(error?.message||String(error||''));
function cancelRecovery(){clearTimeout(recoveryTimer);recoveryTimer=null;}
function scheduleRecovery(delay=5000){if(socialOnly||recoveryTimer)return;recoveryTimer=setTimeout(()=>{recoveryTimer=null;if(online)return;if(activelySinging()||!navigator.onLine){scheduleRecovery(2000);return;}location.reload();},delay);}
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!online)scheduleRecovery(500);});
const chatByRoom={};
const roomChat=room=>chatByRoom[room]||(chatByRoom[room]=[]);
function addChatMessage(message){roomChat(message.room).push(message);chatByRoom[message.room]=roomChat(message.room).slice(-100);if(selected===message.room)renderChat();}
async function sendChatMessage(room,text,system=false){if(!online||!room)return false;const message={id:crypto.randomUUID(),room,name,text:text.slice(0,500),sender:id,system};const result=await lobby.send({type:'broadcast',event:'chat',payload:message});if(result==='ok'){addChatMessage(message);return true;}return false;}
const announce=(room,text)=>sendChatMessage(room,text,true);
function panel(which){
 const search=$('search-panel'),show=which==='search'&&!socialOnly&&selected&&selected!=='D'
 $('tab-chat').setAttribute('aria-pressed',String(!show))
 $('tab-search').setAttribute('aria-pressed',String(!!show))
 if(show){
   search.hidden=false
   if(!search.open)search.showModal()
   $('query').focus()
 }else{
   if(search.open)search.close()
   search.hidden=true
 }
}
$('tab-chat').onclick=()=>{panel('chat');$('chat-input').focus()}
$('tab-search').onclick=$('pick-song').onclick=()=>panel('search')
$('search-close').onclick=$('search-cancel').onclick=()=>panel('chat')
$('search-panel').addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();panel('chat')}})
$('search-panel').addEventListener('cancel',e=>{e.preventDefault();panel('chat')})
$('search-panel').onclick=e=>{if(e.target===$('search-panel'))panel('chat')}
$('retry-karaoke').onclick=$('retry').onclick=()=>location.reload()
let feedbackTimer;
const feedback=(message,duration=6000)=>{
 clearTimeout(feedbackTimer)
 const sheet=document.querySelector('dialog[open] .sheet')
 const box=sheet ? sheet.querySelector('.error')||sheet.appendChild(el('p','error')) : $('feedback')
 box.setAttribute('role','status')
 box.textContent=message
 if(message)feedbackTimer=setTimeout(()=>{if(box.textContent===message)box.textContent=''},duration)
}
const el=(tag,cls,text)=>{const n=document.createElement(tag);n.className=cls;if(text!==undefined)n.textContent=text;return n;};
function setAvatar(node,personName,personPhoto){personPhoto=typeof personPhoto==='string'&&/^data:image\/(jpeg|png|webp);base64,/i.test(personPhoto)?personPhoto:'';node.textContent=personPhoto?'':Array.from(personName||'P')[0].toUpperCase();node.style.backgroundImage=personPhoto?`url("${personPhoto}")`:'';node.classList.toggle('has-photo',!!personPhoto);}
function avatar(personName,personPhoto){const node=el('div','avatar');setAvatar(node,personName,personPhoto);return node;}
function playPreview(video,stream){video.autoplay=true;video.muted=true;video.playsInline=true;video.setAttribute('playsinline','');video.setAttribute('webkit-playsinline','');if(video.srcObject!==stream)video.srcObject=stream;const play=()=>video.play().catch(()=>{});if(video.readyState>=1)play();else video.addEventListener('loadedmetadata',play,{once:true});for(const track of stream.getVideoTracks())track.addEventListener('unmute',play,{once:true});}
const reactionSymbols={like:'👍',heart:'♥',clap:'👏'};
function showReaction(clientId,type='heart'){if(clientId===id&&selected)$('session').dataset.reacted='true';const box=document.getElementById(clientId===id?'self':'media-'+clientId);if(!box)return;const burst=el('span','reaction-burst',reactionSymbols[type]||reactionSymbols.heart);box.append(burst);burst.addEventListener('animationend',()=>burst.remove(),{once:true});}
function realtimeProfiles(){const profiles={};for(const entries of Object.values(lobby?.presenceState?.()||{}))for(const p of entries)if(p.id)profiles[p.id]={name:p.name,photo:p.photo||''};return profiles;}
function profileFor(clientId,fallbackName){if(clientId===id)return{name,photo};if(socialOnly)return{name:fallbackName,photo:''};return realtimeProfiles()[clientId]||{name:fallbackName,photo:''};}
const roomName=room=>states[room]?.display_name||`Sala ${room}`;
function orderedRooms(){return [...new Set([...ROOM_IDS,...Object.keys(states)])].sort((a,b)=>{const ai=ROOM_IDS.indexOf(a),bi=ROOM_IDS.indexOf(b);if(ai>=0||bi>=0)return ai>=0&&bi>=0?ai-bi:ai>=0?-1:1;const count=r=>members.filter(p=>p.roomId===r).length;return count(b)-count(a)||roomName(a).localeCompare(roomName(b),'es');});}
function arrangeParticipants(){
 if(!selected)return
 const left=$('singer-video'),right=$('people-video'),singerId=selected==='D'?null:states[selected]?.singer_client
 for(const node of [...left.children,...right.children]){
  const singer=(node.id==='self'?id:node.id.slice(6))===singerId
  const parent=singer?left:right
  if(node.parentElement!==parent)parent.append(node)
 }
}
const pendingSignals=[];let queue=[],advancing=false;let queuePage=0;
const host=()=>!!selected&&states[selected]?.host_id===uid&&states[selected]?.singer_client===id;
const now=()=>Date.now()+offset;
const target=r=>playbackTarget(r,now(),host());
const resumeTarget=r=>r?.started_at?target(r):0;
let lastPulse=0,accessToken=null,confirmingStart=false,playbackKey=null,playerLoadAt=0;
let lobbyKey=''
function renderLobby(){
  const rooms=orderedRooms()
  const key=JSON.stringify([online,joining,rooms.map(r=>[r,roomName(r),states[r]?.phase,states[r]?.title]),members.map(p=>[p.id,p.name,p.roomId])])
  if(key===lobbyKey)return
  lobbyKey=key
  const current=document.activeElement?.dataset?.joinRoom
  $('lobby-count').textContent=rooms.length+' salas · '+members.length+' '+(members.length===1?'persona':'personas')
  $('rooms').replaceChildren(...rooms.map((room,index)=>{
    const people=members.filter(p=>p.roomId===room),state=states[room],card=el('article','room')
    const top=el('div','top'),symbol=el('span','letter'),count=el('span','badge')
    symbol.append(icon(socialOnly||room==='D'?'camera':['voice','music','sound'][index%3]))
    count.append(icon('user'),document.createTextNode(people.length+' '+(people.length===1?'persona':'personas')))
    top.append(symbol,count)
    const list=el('div','people')
    if(socialOnly)list.append(el('span','empty',people.length?'Sumate a la charla.':'Sé la primera voz.'))
    else if(!people.length)list.append(el('span','empty','Sé la primera voz.'))
    else{
     list.append(el('span','person',people.slice(0,2).map(p=>p.name+(p.id===id?' (vos)':'')).join(', ')))
     if(people.length>2)list.append(el('span','more','+'+(people.length-2)))
    }
    const song=el('div','song'),label=el('div',''),playing=state?.phase==='playing'
    label.append(el('small','',socialOnly||room==='D'?'ENCUENTRO':playing?'EN VIVO':state?.phase==='ready'?'PRÓXIMO TURNO':'KARAOKE'),el('p','',socialOnly||room==='D'?'Chat con video':state?.title||'Elegí la primera canción'))
    const mark=el('span',playing?'equalizer':'song-icon')
    if(playing)[12,19,9,21,14].forEach((h,i)=>{const bar=el('i','');bar.style.cssText='--h:'+h+'px;--delay:'+(-i*.23)+'s';mark.append(bar)})
    else mark.append(icon(socialOnly||room==='D'?'chat':'music'))
    song.append(mark,label)
    const enter=el('button','enter','Entrar')
    enter.append(icon('arrow'))
    enter.dataset.joinRoom=room
    enter.setAttribute('aria-label','Entrar a '+roomName(room))
    enter.disabled=!online||joining
    enter.onclick=()=>{roomAudio.unlock().catch(()=>{});join(room).catch(e=>feedback(e.message))}
    card.append(top,el('h2','',roomName(room)),list,song,enter)
    return card
  }))
  if(current)Array.from(document.querySelectorAll('.enter')).find(button=>button.dataset.joinRoom===current)?.focus({preventScroll:true})
}
function render(){
 $('identity').replaceChildren(avatar(name,photo),el('span','',name),icon('edit'))
 $('create-room').disabled=!online||joining
 document.body.classList.toggle('online',online)
 document.body.classList.toggle('in-room',!!selected)
 document.body.classList.toggle('chat-only-room',socialOnly||selected==='D')
 $('lobby').hidden=!!selected
 if(!selected)renderLobby()
 $('session').hidden=!selected
 $('tab-search').hidden=socialOnly||selected==='D'
 const title=selected?roomName(selected)+' · Canta':'Canta · Karaoke con amigos'
 if(document.title!==title)document.title=title
 if(selected){let self=$('self');if(!self){self=el('div','participant');self.id='self';const video=el('video','');self.append(avatar(name,photo),video,el('p','',name+' · vos'),el('small','',''));$('people-video').prepend(self);}setAvatar(self.querySelector('.avatar'),name,photo);self.querySelector('p').textContent=name+' · vos';self.querySelector('small').textContent=voice?.local.audio?'Mic encendido':'Mic apagado';const video=self.querySelector('video');video.hidden=!voice?.local.video;self.querySelector('.avatar').hidden=!!voice?.local.video;if(voice?.local.video&&!video.srcObject?.getTracks().includes(voice.local.video))playPreview(video,voice.localStreams?.video||new MediaStream([voice.local.video]));}

 if(selected){$('room-title').textContent=roomName(selected);$('room-status').textContent=selected==='D'?'Chat con video':(states[selected]?.phase==='choosing'?'':states[selected]?.title||'');arrangeParticipants();}
 const count=members.filter(p=>p.roomId===selected).length;$('people-count').textContent=count+' '+(count===1?'persona':'personas');renderQueue();turnClock();updateResultButtons();
}
async function refresh(){const [{data,error},{data:songs,error:qe},{data:people,error:pe}]=await Promise.all([client.from('rooms').select('*'),client.from('song_queue').select('*').order('id'),client.rpc('live_members')]);if(socialOnly)return;if(error||qe||pe)throw(error||qe||pe);states=Object.fromEntries(data.map(r=>[r.id,r]));queue=songs;members=people;presence();syncPlayer();}
function updateResultButtons(){for(const button of document.querySelectorAll('#results button[data-video-id]')){const video=button.dataset.videoId;const pending=queue.some(song=>song.client_id===id&&song.room_id===selected&&song.video_id===video)||(host()&&states[selected]?.video_id===video&&states[selected]?.phase!=='choosing');button.disabled=pending||button.dataset.adding==='true';button.textContent=pending?'✓ En tu lista':'Cantar';}}
function renderQueue(){if(!selected)return;const songs=queue.filter(s=>s.room_id===selected);queuePage=Math.min(queuePage,Math.max(0,Math.ceil(songs.length/2)-1));$('queue-count').textContent=songs.length+' '+(songs.length===1?'canción':'canciones');$('song-queue').replaceChildren(...songs.slice(queuePage*2,queuePage*2+2).map((song,i)=>{const row=el('div','queue-item');const info=el('div','');info.append(el('strong','',song.title),el('small','',song.singer_name));row.append(el('span','queue-number',String(queuePage*2+i+1)),info);if(song.user_id===uid){const del=el('button','text-button','×');del.setAttribute('aria-label','Quitar '+song.title);del.onclick=async()=>{const {error}=await client.rpc('remove_queued_song',{song:song.id});if(error)feedback(error.message);await refresh();};row.append(del);}return row;}));if(songs.length>2){const nav=el('div','pages');for(const [label,delta]of [['←',-1],['→',1]]){const b=el('button','text-button',label);b.setAttribute('aria-label',delta<0?'Turnos anteriores':'Turnos siguientes');b.disabled=queuePage+delta<0||queuePage+delta>=Math.ceil(songs.length/2);b.onclick=()=>{queuePage+=delta;renderQueue();};nav.append(b);}$('song-queue').append(nav);}}
function turnClock(){if(!selected)return;const r=states[selected];if(selected==='D'){$('begin').hidden=true;$('stop-song').hidden=true;$('turn-label').textContent='';return;}$('begin').hidden=!(r?.phase==='ready'&&host());$('begin').disabled=starting||!online||!playerReady||now()>=Date.parse(r?.ready_until);$('begin').textContent=playerReady?(voice?.local.audio?'Comenzar':'Activar micrófono y cantar'):'Cargando video…';$('turn-label').textContent=r?.singer_name||'';$('stop-song').hidden=!(host()&&['ready','playing'].includes(r?.phase));
 if(r?.phase==='ready'){const seconds=Math.max(0,Math.ceil((Date.parse(r.ready_until)-now())/1000));$('turn-status').textContent=host()?`Es tu turno. Tenés ${seconds}s para comenzar.`:`${r.singer_name} comienza en hasta ${seconds}s.`;}
 else if(r?.phase==='playing'){const left=Math.ceil((Date.parse(r.updated_at)-now())/1000);$('turn-status').textContent=left>0?`Empieza en ${left} · 00:00`:!r.started_at?'Iniciando desde 00:00…':`Cantando: ${r.singer_name}`;}
 else $('turn-status').textContent='';
}
function updateMic(){const active=!!voice?.local.audio;$('mic').setAttribute('aria-label',active?'Micrófono encendido':'Micrófono apagado');$('mic').setAttribute('aria-pressed',String(active));$('mic').title=active?'Apagar micrófono':'Activar micrófono';}
function updateCamera(active){$('cam').setAttribute('aria-label',active?'Cámara encendida':'Cámara apagada');$('cam').setAttribute('aria-pressed',String(active));$('cam').title=active?'Apagar cámara':'Activar cámara';}
async function clock(){const start=Date.now();const {data,error}=await client.rpc('server_time');if(!error)offset=Date.parse(data)-(start+Date.now())/2;}
async function pulse(){if(!selected||!online)return;const room=selected;const {error}=await client.rpc('room_pulse',{room,client:id,singer:name,mic_on:!!voice?.local.audio,cam_on:!!voice?.local.video}).abortSignal(AbortSignal.timeout(4000));if(error)throw error;if(selected===room)lastPulse=Date.now();}
async function track(){
 if(socialOnly){
  if(online&&selected&&lobby){
   const sent=await lobby.track({name,mic:!!voice?.local.audio,cam:!!voice?.local.video})
   if(sent!=='ok')throw Error('No se pudo actualizar tu presencia.')
  }
  return
 }
 if(selected)await pulse();if(online){const profile={id,name,roomId:selected,mic:!!voice?.local.audio,cam:!!voice?.local.video};if(photo)profile.photo=photo;await lobby.track(profile);}}
function presence(){render();if(!voice)return;
 for(let i=pendingSignals.length-1;i>=0;i--){const p=pendingSignals[i];if(Date.now()-p.received>15000){pendingSignals.splice(i,1);continue;}if(p.room===selected&&members.some(m=>m.id===p.from&&m.roomId===selected)){pendingSignals.splice(i,1);voice.receive(p.from,p.data).catch(()=>feedback('No se pudo conectar la voz. Volvé a entrar.'));}}
 const peers=members.filter(p=>p.roomId===selected&&p.id!==id);
 for(const p of peers)voice.connect(p.id).catch(e=>feedback('No se pudo iniciar la conexión de voz: '+e.message));
 for(const peer of voice.peers.keys())if(!peers.some(p=>p.id===peer))voice.remove(peer);
 for(const p of peers){const node=document.getElementById('media-'+p.id),profile=profileFor(p.id,p.name);if(node){node.querySelector('p').textContent=profile.name+(p.mic?' · ♩':'');setAvatar(node.querySelector('.avatar'),profile.name,profile.photo);node.querySelector('video').hidden=!p.cam;node.querySelector('.avatar').hidden=!!p.cam;}}
}
function remoteStream(peer,stream){let box=document.getElementById('media-'+peer);if(!stream){roomAudio.remove(peer);box?.remove();return;}if(!box){box=el('div','participant');box.id='media-'+peer;const v=el('video','');const member=members.find(p=>p.id===peer),profile=profileFor(peer,member?.name||'Participante');v.hidden=!member?.cam;box.append(avatar(profile.name,profile.photo),v,el('p','',profile.name),el('small','','Conectando…'));$('people-video').append(box);}const v=box.querySelector('video');if(stream.getVideoTracks().length)playPreview(v,stream);roomAudio.add(peer,stream);arrangeParticipants();}

function renderChat(){if(!selected)return;const box=$('messages'),nearEnd=box.scrollHeight-box.clientHeight-box.scrollTop<50;box.replaceChildren(...roomChat(selected).map(m=>{const row=el('div','message'+(m.system?' system-message':''));if(m.system){row.append(el('p','',m.text));return row;}const profile=profileFor(m.sender,m.name);row.append(avatar(profile.name,profile.photo));const body=el('div','');body.append(el('strong','',profile.name),el('p','',m.text));row.append(body);return row;}));if(nearEnd||roomChat(selected).at(-1)?.sender===id)box.scrollTop=box.scrollHeight;}
$('chat-form').onsubmit=async e=>{e.preventDefault();const text=$('chat-input').value.trim();if(!text||!online||!selected)return;if(await sendChatMessage(selected,text)){$('chat-input').value='';}else feedback('No se pudo enviar el mensaje. Intentá de nuevo.');};
async function join(room){
 if(!room||!online||joining||selected===room)return
 const returning=members.some(member=>member.id===id&&member.roomId===room)
 joining=true
 if(selected)await leave()
 const version=++epoch
 selected=room
 const route=new URL(location.href);route.searchParams.set('sala',room);route.hash=''
 history.replaceState(null,'',route.pathname+route.search)
 try{
  voice=new VoiceRoom({id,iceServers:config.iceServers,
   send:(to,data)=>{if(version===epoch)return lobby.send({type:'broadcast',event:'signal',payload:{from:id,to,room,data}})},
   onStream:(...args)=>{if(version===epoch)remoteStream(...args)},
   onStatus:(peer,status)=>{
    if(version!==epoch)return
    const n=document.getElementById('media-'+peer)?.querySelector('small')
    if(n)n.textContent=({connected:'Voz conectada',failed:'Sin conexión',connecting:'Conectando…',disconnected:'Reconectando…'})[status]||status
   }
  })
  if(socialOnly)members=[]
  lastPulse=Date.now();render();renderChat();panel('chat');scrollTo(0,0)
  if(socialOnly){connectLounge(room,version);return}
  await track()
  if(version!==epoch)return
  if(room!=='D')await client.rpc('advance_room',{room})
  if(version!==epoch)return
  await refresh()
  if(version!==epoch)return
  if(!returning)announce(room,name+' se unió a la sala.').catch(()=>{})
 }catch(error){
   if(version===epoch)await leave(false)
   throw new Error('No pudimos entrar a la sala. Volvé a intentarlo.')
 }finally{joining=false;render()}
}
async function leave(notify=true){
 const previous=selected
 ++epoch
 // Media must stop synchronously, even if a network request stalls.
 voice?.close();voice=null;roomAudio.clear();pendingSignals.length=0
 selected=null;queuePage=0
 panel('chat')
 $('chat-input').value='';$('messages').replaceChildren()
 delete $('session').dataset.reacted
 const route=new URL(location.href)
 route.searchParams.delete('sala');route.hash=''
 history.replaceState(null,'',route.pathname+route.search)
 feedback('')
 destroyPlayer()
 $('people-video').replaceChildren();$('singer-video').replaceChildren()
 updateMic();updateCamera(false)
 $('mic').disabled=$('cam').disabled=false
 members=members.filter(p=>p.id!==id)
 render();scrollTo(0,0)
 if(!previous)return
 if(socialOnly){
  const old=lobby;lobby=null
  if(old)roomService.removeChannel(old).catch(()=>{})
  directory?.untrack().catch(()=>{})
  online=directoryOnline
  $('connection').textContent=online?'En línea':'Sin conexión'
  $('retry').hidden=online
  lobbyMembers()
  return
 }
 if(notify&&online)announce(previous,name+' salió de la sala.').catch(()=>{})
 if(client)try{await client.rpc('leave_room',{room:previous,client:id}).abortSignal(AbortSignal.timeout(3000))}catch{}
 if(!selected)track().catch(()=>{})
}
function destroyPlayer(){playbackKey=null;player?.destroy?.();player=null;playerReady=false;loaded=null;if(!$('player')){const n=el('div','');n.id='player';$('player-shell').prepend(n);}$('player-empty').hidden=false;}
async function confirmStart(){const r=states[selected],position=player?.getCurrentTime?.()||0;if(confirmingStart||!host()||r?.phase!=='playing'||r.started_at||player?.getPlayerState?.()!==1||position<.5)return;confirmingStart=true;try{const {error}=await client.rpc('confirm_song_started',{room:selected,client:id,at_position:position});if(error)throw error;await refresh();}catch(e){feedback('No se pudo confirmar el inicio: '+e.message);}finally{confirmingStart=false;}}
let finishingSong=false,starting=false;
async function finishCurrentSong(){if(finishingSong||!host())return;const room=selected,singer=states[room]?.singer_name||name;finishingSong=true;try{const {error}=await client.rpc('finish_song',{room,client:id});if(error)throw error;await announce(room,`${singer} terminó de cantar.`);await refresh();}finally{finishingSong=false;}}
function syncPlayer(){if(!selected)return;if(selected==='D'){if(player)destroyPlayer();return;}const r=states[selected];if(!r?.video_id||r.phase==='choosing'){if(player)destroyPlayer();return;}if(!apiReady){ensurePlayerAPI();return;}if(!player){createPlayer(r);return;}if(!playerReady){if(Date.now()-playerLoadAt>8000)feedback('YouTube no terminó de cargar. Podés terminar este turno y elegir otra canción.');return;}
 const key=r.video_id+':'+r.singer_client+':'+r.updated_at;
 if(playbackKey!==key){playbackKey=key;loaded=r.video_id;player.cueVideoById({videoId:loaded,startSeconds:resumeTarget(r)});return;}
 $('player-empty').hidden=true;
 if(shouldStart(r,now(),host())){
  if(r.started_at&&Math.abs(player.getCurrentTime()-target(r))>0.3)player.seekTo(target(r),true);
  const state=player.getPlayerState();if(![1,3].includes(state))player.playVideo();else if(state===1&&host()&&!r.started_at)confirmStart();
 }else if(player.getPlayerState()===1)player.pauseVideo();
}
function createPlayer(r){playerLoadAt=Date.now();loaded=r.video_id;playbackKey=r.video_id+':'+r.singer_client+':'+r.updated_at;$('player-empty').hidden=true;const frame=el('iframe','');frame.id='player';frame.title='Reproductor de karaoke';frame.allow='autoplay; encrypted-media; picture-in-picture';frame.referrerPolicy='strict-origin-when-cross-origin';frame.src='https://www.youtube-nocookie.com/embed/'+r.video_id+'?'+new URLSearchParams({enablejsapi:'1',playsinline:'1',origin:location.origin,start:String(Math.floor(resumeTarget(r))),autoplay:'0',controls:'0',disablekb:'1',fs:'0'});$('player').replaceWith(frame);player=new YT.Player('player',{events:{onReady:e=>{if(e.target!==player||!selected)return;player.setVolume(host()?65:35);playerReady=true;turnClock();syncPlayer();},onStateChange:e=>{if(e.target!==player||!selected)return;if(e.data===1)confirmStart();if(e.data===0&&host()&&states[selected]?.phase==='playing'&&states[selected]?.started_at)finishCurrentSong().catch(error=>feedback(error.message));},onError:()=>feedback('YouTube no permite reproducir este video. Podés parar la canción.'),onAutoplayBlocked:()=>feedback('Tocá la pantalla para habilitar el audio.')}});}
window.onYouTubeIframeAPIReady=()=>{apiReady=true;syncPlayer();};
let apiLoading=false
function ensurePlayerAPI(){
 if(apiLoading||apiReady)return
 apiLoading=true
 const script=document.createElement('script')
 script.src='https://www.youtube.com/iframe_api'
 script.onerror=()=>{
  if(selected)feedback('No se pudo abrir el reproductor. Verificá tu conexión.')
  setTimeout(()=>{apiLoading=false;script.remove()},15000)
 }
 document.head.append(script)
}
$('leave').onclick=()=>leave().catch(e=>feedback(e.message));$('home').onclick=e=>{e.preventDefault();leave().catch(e=>feedback(e.message));};
async function toggleMedia(kind){
 const current=voice, isAudio=kind==='audio',button=$(isAudio?'mic':'cam')
 if(!current||button.disabled)return
 button.disabled=true
 try{
  const active=await current.toggle(kind)
  if(voice!==current)return
  if(isAudio)updateMic();else updateCamera(active)
  render()
  if(active){
   const t=current.local[kind]
   t?.addEventListener('ended',()=>{
    if(voice===current&&current.local[kind]===t){
      toggleMedia(kind)
      feedback(isAudio?'Se desconectó el micrófono.':'Se desconectó la cámara.')
    }
   },{once:true})
  }
  try{await track()}catch{if(voice===current)feedback('Reconectando con la sala…')}
 }catch(error){
  if(voice===current)feedback(isAudio?'No se pudo activar el micrófono. Revisá los permisos.':'No se pudo activar la cámara. Revisá los permisos.')
 }finally{if(voice===current)button.disabled=false}
}
$('mic').onclick=()=>toggleMedia('audio')
$('cam').onclick=()=>toggleMedia('video')
$('reactions').onclick=async event=>{const button=event.target.closest('button[data-reaction]');if(!button||!online||!selected||Date.now()-Number($('reactions').dataset.sent||0)<500)return;const type=button.dataset.reaction;if(!reactionSymbols[type])return;$('reactions').dataset.sent=String(Date.now());const version=epoch;const result=await lobby.send({type:'broadcast',event:'reaction',payload:{room:selected,from:id,type}}).catch(()=>null);if(result==='ok'&&version===epoch)showReaction(id,type);};
async function ensureLiveMic(){
 const room=voice
 if(!room)throw Error('La sala se cerró.')
 if(!room.local.audio)await toggleMedia('audio')
 const audio=room.local.audio
 if(voice!==room||audio?.readyState!=='live'||!audio.enabled)throw Error('Activá tu micrófono para empezar a cantar.')
 return true
}
$('begin').onclick=async()=>{if(!host()||!voice||starting)return;const room=selected,version=epoch;starting=true;$('begin').disabled=true;try{await ensureLiveMic();if(selected!==room||epoch!==version||!host())return;const {error}=await client.rpc('begin_song',{room,client:id});if(error)throw error;await refresh();}catch(e){feedback(e?.name==='NotAllowedError'||e?.name==='NotFoundError'?'Debés activar tu micrófono para comenzar a cantar.':e.message||'Debés activar tu micrófono para comenzar a cantar.',8000);}finally{starting=false;turnClock();}};
$('stop-song').onclick=async()=>{if(!host())return;player?.pauseVideo?.();$('stop-song').disabled=true;try{await finishCurrentSong();}catch(e){feedback(e.message);}finally{$('stop-song').disabled=false;}};
$('share').onclick=async()=>{
 const link=new URL(location.pathname,location.origin)
 link.searchParams.set('sala',selected)
 try{await navigator.clipboard.writeText(link.href);feedback('Enlace de la sala copiado.')}
 catch{
   const dialog=el('dialog','share-dialog'),sheet=el('div','sheet')
   const title=el('h2','','Invitá a tus amigos'),input=el('input',''),done=el('button','profile-save','Cerrar')
   input.readOnly=true;input.value=link.href;input.setAttribute('aria-label','Enlace para compartir')
   done.onclick=()=>dialog.close();dialog.onclose=()=>dialog.remove()
   sheet.append(title,input,el('p','','Seleccioná y copiá este enlace.'),done);dialog.append(sheet);document.body.append(dialog);dialog.showModal();input.select()
 }
}
let pendingPhoto=photo;
function renderProfilePreview(){$('profile-remove-photo').disabled=!pendingPhoto;const preview=$('profile-preview');preview.replaceChildren(avatar($('profile-name').value.trim()||name,pendingPhoto));}
$('identity').onclick=()=>{$('profile-name').value=name;pendingPhoto=photo;$('profile-photo').value='';renderProfilePreview();$('profile-dialog').showModal();};
$('profile-close').onclick=()=>$('profile-dialog').close();
$('profile-dialog').onclick=e=>{if(e.target===$('profile-dialog'))$('profile-dialog').close();};
$('profile-name').oninput=renderProfilePreview;
$('profile-remove-photo').onclick=()=>{pendingPhoto='';$('profile-photo').value='';renderProfilePreview();};
$('profile-photo').onchange=async()=>{const file=$('profile-photo').files[0];if(!file)return;if(file.size>8_000_000){feedback('La foto es demasiado grande. Elegí una de menos de 8 MB.');return;}try{const image=await createImageBitmap(file),size=192,scale=Math.max(size/image.width,size/image.height),canvas=document.createElement('canvas');canvas.width=size;canvas.height=size;const context=canvas.getContext('2d');context.drawImage(image,(size-image.width*scale)/2,(size-image.height*scale)/2,image.width*scale,image.height*scale);image.close();pendingPhoto=canvas.toDataURL('image/jpeg',.76);renderProfilePreview();}catch{feedback('No se pudo leer esa imagen. Probá con JPG, PNG o WebP.');}};
$('profile-form').onsubmit=async e=>{e.preventDefault();const nextName=$('profile-name').value.trim().slice(0,60);if(!nextName)return feedback('Escribí tu nombre.');try{localStorage.setItem('canta:name',nextName);if(pendingPhoto)localStorage.setItem('canta:photo',pendingPhoto);else localStorage.removeItem('canta:photo');}catch{feedback('El navegador no pudo guardar la foto. Probá con otra más pequeña.');return;}name=nextName;photo=pendingPhoto;$('profile-dialog').close();render();renderChat();if(online)await track().catch(()=>{});feedback(localStorage.volatile?'Perfil actualizado solo para esta pestaña.':'Perfil actualizado.');};
$('create-room').onclick=()=>{$('room-name').value='';$('room-dialog').showModal();$('room-name').focus();};
$('room-close').onclick=()=>$('room-dialog').close();
$('room-dialog').onclick=e=>{if(e.target===$('room-dialog'))$('room-dialog').close();};
$('room-form').onsubmit=async e=>{e.preventDefault();const roomName=$('room-name').value.trim();if(roomName.length<2)return feedback('Usá al menos dos caracteres.');const button=$('room-form').querySelector('[type=submit]');button.disabled=true;try{const {data,error}=await client.rpc('create_room',{room_name:roomName});if(error)throw error;await refresh();$('room-dialog').close();await join(data);feedback('Sala creada. Quedará disponible permanentemente.');}catch(error){feedback(error.message||'No se pudo crear la sala.');}finally{button.disabled=false;}};
const cache=new Map();
$('search').onsubmit=async e=>{e.preventDefault();if(busy)return;const q=$('query').value.trim();if(!q)return;
 busy=true;$('results').replaceChildren();$('search-go').disabled=true;$('search-status').textContent='Buscando karaokes…';
 try{let results=cache.get(q.toLowerCase());if(!results){const {data,error}=await client.functions.invoke('youtube-search',{body:{action:'search',query:q}});if(error)throw new Error(data?.error||'No se pudo buscar en YouTube.');if(data?.error)throw new Error(data.error);results=data?.items||[];cache.set(q.toLowerCase(),results);}
 let resultPage=0;const showResults=()=>{$('results').replaceChildren(...results.slice(resultPage*2,resultPage*2+2).map(item=>{const card=el('article','result');const img=el('img','');img.src=item.snippet.thumbnails?.medium?.url||item.snippet.thumbnails?.default?.url||'';img.alt='';const title=new DOMParser().parseFromString(item.snippet.title,'text/html').body.textContent;const button=el('button','','Cantar');button.dataset.videoId=item.id.videoId;button.onclick=async()=>{button.dataset.adding='true';button.disabled=true;panel('chat');try{const room=selected,version=epoch,{data:detail,error:detailError}=await client.functions.invoke('youtube-search',{body:{action:'detail',videoId:item.id.videoId}});if(detailError)throw new Error(detail?.error||'No se pudo consultar la duración.');if(detail?.error)throw new Error(detail.error);const seconds=detail?.seconds;if(!Number.isInteger(seconds))throw new Error('Este video no tiene una duración disponible.');if(epoch!==version)return;await pulse();if(epoch!==version)return;const {error}=await client.rpc('enqueue_song',{room,video:item.id.videoId,song_title:title,singer:name,client:id,seconds});if(error)throw error;await refresh();if(epoch!==version)return;if(!queue.some(s=>s.room_id===room&&s.client_id===id&&s.video_id===item.id.videoId)&&!(host()&&states[room]?.video_id===item.id.videoId))throw new Error('La canción no quedó en la lista. Volvé a entrar a la sala.');await announce(room,`${name} solicitó “${title}”.`);feedback('Canción agregada a la lista.');}catch(e){feedback(e.message);}finally{delete button.dataset.adding;updateResultButtons();}};card.append(img,el('h3','',title),el('small','',item.snippet.channelTitle),button);return card;}));if(results.length>2){const nav=el('div','pages');const label=el('span','',`${resultPage+1} / ${Math.ceil(results.length/2)}`);for(const [text,delta]of [['←',-1],['→',1]]){const b=el('button','',text);b.setAttribute('aria-label',delta<0?'Resultados anteriores':'Más resultados');b.disabled=resultPage+delta<0||resultPage+delta>=Math.ceil(results.length/2);b.onclick=()=>{resultPage+=delta;showResults();};nav.append(b);}nav.append(label);$('results').append(nav);}};showResults();updateResultButtons();$('search-status').textContent=results.length?`${results.length} karaokes encontrados.`:'No encontramos títulos con “karaoke”. Probá con otro nombre.';
 }catch(error){$('search-status').textContent=error.message;}finally{busy=false;$('search-go').disabled=false;}
};
// If karaoke cannot start, use Luma's public Realtime service only. The
// directory carries anonymous counts. Voice signalling and chat stay in
// separate per-room channels. No account, profile photo or database writes.
let socialOnly=false,directory,roomService,directoryOnline=false,primaryTimer
const loungeTopic='luma.v1.canta.'
const validPeer=key=>typeof key==='string'&&devicePattern.test(key)
function lobbyMembers(){
 if(selected||!directory)return
 members=[]
 for(const [key,items] of Object.entries(directory.presenceState())){
  const roomId=items.at(-1)?.roomId
  if(validPeer(key)&&key!==id&&ROOM_IDS.includes(roomId))members.push({id:key,roomId})
 }
 render()
}
function connectLounge(room,version){
 const channel=lobby=roomService.channel(loungeTopic+'room.'+room,{
  config:{broadcast:{self:false,ack:true},presence:{key:id}}
 })
 const current=()=>lobby===channel&&epoch===version&&selected===room
 const peer=key=>key!==id&&members.find(p=>p.id===key)
 online=false
 $('connection').textContent='Conectando…'
 render()
 channel.on('presence',{event:'sync'},()=>{
  if(!current())return
  members=[]
  for(const [key,items] of Object.entries(channel.presenceState())){
   const p=items.at(-1)
   if(!validPeer(key)||typeof p?.name!=='string'||!p.name.trim())continue
   members.push({id:key,name:p.name.slice(0,60),roomId:room,mic:p.mic===true,cam:p.cam===true})
  }
  presence()
 }).on('broadcast',{event:'signal'},({payload:p})=>{
  if(!current()||p?.room!==room||p.to!==id||!validPeer(p.from)||p.from===id||!p.data)return
  if(!peer(p.from)){
    if(pendingSignals.length<100)pendingSignals.push({...p,received:Date.now()})
    return
  }
  voice?.receive(p.from,p.data).catch(()=>feedback('No se pudo conectar la voz. Volvé a entrar.'))
 }).on('broadcast',{event:'chat'},({payload:m})=>{
  if(!current()||m?.room!==room||typeof m.text!=='string')return
  const sender=peer(m.sender)
  if(sender&&m.text.trim())addChatMessage({room,name:sender.name,sender:sender.id,text:m.text.slice(0,500)})
 }).on('broadcast',{event:'reaction'},({payload:r})=>{
  if(current()&&r?.room===room&&peer(r.from)&&Object.hasOwn(reactionSymbols,r.type))showReaction(r.from,r.type)
 }).subscribe(async status=>{
  if(!current())return
  try{
   if(status!=='SUBSCRIBED')throw Error()
   online=true
   await track()
   if(!current())return
   directory.track({roomId:room}).catch(()=>{})
   $('connection').textContent='En línea'
   render()
  }catch{
   if(!current())return
   leave(false)
   feedback('Se cortó la conexión con la sala. Volvé a entrar.')
  }
 })
}
async function startLounges(){
 if(socialOnly||ready||online)return
 socialOnly=true
 clearTimeout(primaryTimer);cancelRecovery()
 if(lobby)client.removeChannel(lobby).catch(()=>{})
 lobby=null
 id='canta-'+crypto.randomUUID()
 states=Object.fromEntries(ROOM_IDS.map(room=>[room,{display_name:'Sala '+room}]))
 members=[];queue=[];lobbyKey=''
 $('create-room').hidden=true
 $('rooms').setAttribute('aria-label','Salas públicas de voz y video')
 document.querySelector('.lead p').textContent='Elegí una sala, invitá a tus amigos y charlá en vivo.'
 document.querySelector('.eyebrow').lastChild.textContent='Salas de voz y video'
 $('social-notice').hidden=false
 $('connection').textContent='Conectando…'
 render()
 try{
  const {default:sdk}=await import('../luma-digi-arcade/luma/supabase.js')
  roomService=sdk.createClient('https://tjohzgssrvqubfptomeq.supabase.co','sb_publishable_ERyxo1eMrTXjXdKg3mTq6w_l0ysTOtm',{
    auth:{storageKey:'luma-canta-public',persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
    realtime:{timeout:14000}
  })
  directory=roomService.channel(loungeTopic+'directory',{config:{presence:{key:id}}})
  directory.on('presence',{event:'sync'},lobbyMembers).subscribe(status=>{
   directoryOnline=status==='SUBSCRIBED'
   if(selected){
    if(directoryOnline&&online)directory.track({roomId:selected}).catch(()=>{})
    return
   }
   online=directoryOnline
   $('connection').textContent=online?'En línea':'Sin conexión'
   $('retry').hidden=online
   lobbyMembers()
   if(!online||ready)return
   ready=true
   const route=new URLSearchParams(location.search).get('sala')||location.hash.slice(1)
   if(ROOM_IDS.includes(route))join(route).catch(e=>feedback(e.message))
   else if(route)feedback('Elegí una de las salas de voz disponibles.')
  })
 }catch{
  $('connection').textContent='Sin conexión'
  $('retry').hidden=false
  feedback('No pudimos conectar con las salas. Verificá tu conexión y volvé a intentar.')
 }
}

async function start(){render();primaryTimer=setTimeout(startLounges,8000);if(!config.supabaseUrl||!config.supabaseKey){$('connection').textContent='Salas pendientes de conexión a Supabase. Todavía no se puede entrar.';return;}
 try{const {createClient}=await import('https://esm.sh/@supabase/supabase-js@2');if(socialOnly)return;client=createClient(config.supabaseUrl,config.supabaseKey,{auth:{storage:localStorage,persistSession:true,autoRefreshToken:true}});const {data:session}=await client.auth.getSession();if(socialOnly)return;let user=session.session?.user;if(!user){const {data,error}=await client.auth.signInAnonymously();if(error)throw error;user=data.user;}if(socialOnly)return;uid=user.id;accessToken=(await client.auth.getSession()).data.session?.access_token;client.auth.onAuthStateChange((event,session)=>{accessToken=session?.access_token;if((event==='SIGNED_OUT'||!session)&&!activelySinging())scheduleRecovery(1000);else if(session&&online)cancelRecovery();});
 await clock();if(socialOnly)return;await refresh();if(socialOnly)return;lobby=client.channel('canta-lobby',{config:{presence:{key:id}}});lobby.on('broadcast',{event:'chat'},({payload:m})=>{if(!m||!Object.hasOwn(states,m.room)||selected!==m.room||typeof m.text!=='string'||typeof m.name!=='string'||(!m.system&&!members.some(p=>p.id===m.sender&&p.roomId===m.room)))return;addChatMessage({...m,system:!!m.system,name:m.name.slice(0,60),text:m.text.slice(0,500)});}).on('broadcast',{event:'reaction'},({payload:r})=>{if(r?.room!==selected||!members.some(member=>member.id===r.from&&member.roomId===selected))return;showReaction(r.from,r.type);}).on('presence',{event:'sync'},()=>refresh().catch(()=>{})).on('broadcast',{event:'signal'},({payload:p})=>{if(!p||p.to!==id||p.room!==selected)return;if(!members.some(m=>m.id===p.from&&m.roomId===selected)){if(pendingSignals.length<100)pendingSignals.push({...p,received:Date.now()});return;}voice?.receive(p.from,p.data).catch(()=>feedback('No se pudo conectar la voz. Volvé a entrar en la sala.'));}).on('postgres_changes',{event:'*',schema:'public',table:'song_queue'},()=>refresh().catch(()=>{})).on('postgres_changes',{event:'*',schema:'public',table:'rooms'},({new:r,old})=>{if(r?.id)states[r.id]=r;else if(old?.id)delete states[old.id];render();syncPlayer();}).subscribe(async status=>{
 if(socialOnly)return
 online=status==='SUBSCRIBED'
 if(online)clearTimeout(primaryTimer)
 else if(!ready)return startLounges()
 $('connection').textContent=online?'En línea':'Reconectando…'
 $('retry').hidden=online
 render()
 if(!online){scheduleRecovery(6000);return}
 cancelRecovery()
 try{
  await track();await refresh()
  if(!ready){
    ready=true
    const room=new URLSearchParams(location.search).get('sala')||decodeURIComponent(location.hash.slice(1))
    if(Object.hasOwn(states,room))await join(room)
    else if(room)feedback('Esta sala no está disponible. Elegí otra.')
  }
 }catch(error){
  feedback(error.message||'No se pudo abrir la sala.')
  $('retry').hidden=false
 }
});
 setInterval(async()=>{if(socialOnly||!online||advancing)return;advancing=true;try{await pulse();const {error}=await client.rpc('room_sweep');if(error)throw error;await refresh();if($('feedback').textContent==='Comprobando conexión con la sala…')feedback('');}catch(e){if(expiredError(e)){feedback('La sesión venció. Reconectando…');online=false;scheduleRecovery(1000);}else if(selected)feedback('Comprobando conexión con la sala…');}finally{advancing=false;}},2000);
 setInterval(()=>{turnClock();syncPlayer();},250);setInterval(()=>!socialOnly&&clock().catch(()=>{}),60000);

 }catch(e){await startLounges()}
}
window.addEventListener('pagehide',()=>{++epoch;voice?.close();voice=null;roomAudio.clear();lobby?.untrack();directory?.untrack()})
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()})
updateMic();updateCamera(false)
start()


if(syntheticTest){
 const controls=el('div',''),run=el('button','','Iniciar prueba sintética en D'),stop=el('button','','Detener prueba');controls.append(run,stop);controls.style.cssText='position:fixed;top:0;right:0;z-index:100;background:#19231e;padding:6px';document.body.append(controls);
 let testContext,testTimer,testOsc;
 const cleanup=()=>{clearInterval(testTimer);testOsc?.stop();testOsc=null;testContext?.close();testContext=null;};
 stop.onclick=()=>{cleanup();leave();run.disabled=false;};
 run.onclick=async()=>{if(!online){feedback('Esperando conexión a las salas.');return;}run.disabled=true;try{
 testContext=new AudioContext();await testContext.resume();const destination=testContext.createMediaStreamDestination(),gain=testContext.createGain();gain.gain.value=0;testOsc=testContext.createOscillator();testOsc.frequency.value=440;testOsc.connect(gain);gain.connect(destination);testOsc.start();
 const canvas=document.createElement('canvas');canvas.width=480;canvas.height=270;const drawing=canvas.getContext('2d');let tick=0;
 testTimer=setInterval(()=>{tick++;drawing.fillStyle='#193a2a';drawing.fillRect(0,0,480,270);drawing.fillStyle='#d9f99c';drawing.font='bold 32px sans-serif';drawing.fillText('PRUEBA CODEX',70,80);drawing.font='24px sans-serif';drawing.fillText('Video sintético · '+(tick/10).toFixed(1)+' s',65,140);drawing.beginPath();drawing.arc(40+(tick*8)%400,210,18,0,Math.PI*2);drawing.fill();if(tick%20===0){const t=testContext.currentTime;gain.gain.setValueAtTime(0,t);gain.gain.linearRampToValueAtTime(.08,t+.02);gain.gain.linearRampToValueAtTime(0,t+.22);}},100);
 const video=canvas.captureStream(10).getVideoTracks()[0],audio=destination.stream.getAudioTracks()[0];roomAudio.unlock().catch(()=>{});await join('D');voice.local={audio,video};for(const peer of voice.peers.values())for(const kind of ['audio','video'])if(peer[kind])await peer[kind].sender.replaceTrack(voice.local[kind]);updateMic();updateCamera(true);await track();render();feedback('Prueba sintética: imagen animada y tono breve cada 2 segundos.');
 }catch(e){cleanup();run.disabled=false;feedback('Error de prueba: '+e.message);}};
 window.addEventListener('pagehide',cleanup);
}
