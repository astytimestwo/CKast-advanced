'use strict';
const api=window.ckast;
const state={library:{items:[],root:'D:\\ckast_d'},resume:null,setup:null,status:null,selected:null,query:'',preferences:{launchAtSignIn:false}};
const el=id=>document.getElementById(id);
function time(value){value=Math.max(0,Number(value)||0);const h=Math.floor(value/3600),m=Math.floor(value%3600/60),s=Math.floor(value%60);return(h?h+':'+String(m).padStart(2,'0'):m)+':'+String(s).padStart(2,'0')}
function runtime(value){const m=Math.round((Number(value)||0)/60);return m?(m>59?Math.floor(m/60)+'h '+m%60+'m':m+'m'):'Runtime unknown'}
function toast(message,error){const node=el('toast');node.textContent=message;node.classList.toggle('error',!!error);node.classList.remove('hidden');clearTimeout(toast.timer);toast.timer=setTimeout(()=>node.classList.add('hidden'),4200)}
async function run(action,message){try{const result=await action();if(message)toast(message);return result}catch(error){toast(error.message||String(error),true);throw error}}
function view(id){document.querySelectorAll('.view').forEach(node=>node.classList.toggle('active',node.id===id));document.querySelectorAll('.nav').forEach(node=>node.classList.toggle('active',node.dataset.view===id))}
function art(item,parent){const preserved=[...parent.children].filter(child=>child.id);parent.textContent='';const addFallback=()=>{const fallback=document.createElement('div');fallback.className='fallback';fallback.textContent='CK';parent.prepend(fallback)};if(item&&item.hasPreview){const image=document.createElement('img');image.src='ckast://media/'+encodeURIComponent(item.id);image.alt='';image.onerror=()=>{image.remove();addFallback()};parent.appendChild(image)}else addFallback();preserved.forEach(child=>parent.appendChild(child))}
function renderSetup(){const setup=state.setup||{},status=el('tools-status');el('setup-overlay').classList.toggle('hidden',!!setup.ready);status.textContent=setup.ready?'Ready':'Needs setup';status.classList.toggle('success',!!setup.ready);const working=['preparing','downloading','verifying','installing'].includes(setup.phase);el('install-tools').disabled=working;el('setup-progress-wrap').classList.toggle('hidden',!working&&setup.phase!=='error');el('setup-progress').style.width=Math.round((setup.progress||0)*100)+'%';el('setup-status').textContent=(setup.phase||'idle')+(setup.tool?' · '+setup.tool.toUpperCase():'')+(setup.error?' · '+setup.error:'')}
function renderPreferences(){const enabled=!!state.preferences.launchAtSignIn,button=el('launch-at-sign-in');button.textContent=enabled?'On':'Off';button.setAttribute('aria-pressed',String(enabled));button.classList.toggle('enabled',enabled)}
function renderResume(){el('resume-card').classList.toggle('hidden',!state.resume);if(!state.resume)return;el('resume-title').textContent=state.resume.title;el('resume-meta').textContent=time(state.resume.positionSeconds)+' of '+time(state.resume.durationSeconds)+' · settings remembered'}
function renderLibrary(){const library=state.library;el('library-root').textContent=library.root||'D:\\ckast_d';el('library-summary').textContent=library.scanning?'Scanning…':library.items.length+(library.items.length===1?' film':' films')+' · '+library.root;el('library-error').textContent=library.error||'';el('library-error').classList.toggle('hidden',!library.error);const query=state.query.toLowerCase();const items=library.items.filter(item=>!query||item.title.toLowerCase().includes(query)||item.relativePath.toLowerCase().includes(query));const grid=el('movie-grid');grid.textContent='';el('empty-library').classList.toggle('hidden',library.items.length>0||library.scanning);items.forEach(item=>{const card=document.createElement('article');card.className='movie-card';card.tabIndex=0;const poster=document.createElement('div');poster.className='poster';art(item,poster);const length=document.createElement('span');length.className='runtime';length.textContent=runtime(item.duration);poster.appendChild(length);const title=document.createElement('h3');title.textContent=item.title;const meta=document.createElement('p');meta.textContent=(item.height?item.height+'p':'Video')+' · '+item.audioCount+' audio';card.append(poster,title,meta);card.onclick=()=>openDialog(item);card.onkeydown=event=>{if(event.key==='Enter')openDialog(item)};grid.appendChild(card)})}
function openDialog(item){state.selected=item;const title=el('dialog-title');title.textContent=item.title;title.title=item.title;el('dialog-meta').textContent=runtime(item.duration)+' · '+(item.width?item.width+' × '+item.height:'Resolution unknown')+' · '+item.audioCount+' audio tracks';el('dialog-path').textContent=item.relativePath;art(item,el('dialog-art'));el('movie-dialog').showModal()}
function currentItem(){const id=state.status&&state.status.currentLibraryId;return state.library.items.find(item=>item.id===id)||state.selected}
function renderSubs(item){const select=el('subtitle-track'),current=select.value;select.textContent='';select.add(new Option('Off','off'));const media=item&&item.media||{};(media.subtitles||[]).forEach(track=>select.add(new Option((track.language||'Embedded')+(track.title?' · '+track.title:''),'embedded:'+track.subtitleIndex)));(item&&item.externalSubtitles||[]).forEach(track=>select.add(new Option((track.language||'External')+' · '+track.fileName,'external:'+track.filePath)));if([...select.options].some(option=>option.value===current))select.value=current}
function renderStatus(){
    const status=state.status||{},player=status.player||{},item=player.loaded?currentItem():null;
    const title=el('player-page-title');
    title.textContent=item?item.title:(player.loaded?'Opened movie':'Nothing selected yet.');
    title.title=item?item.title:'';
    el('player-page-lede').textContent=player.loaded?(player.paused?'Paused locally and ready for synchronized playback.':'Playing local audio with TV controls close at hand.'):'Choose a film from Library to open its audio window and TV stream.';
    el('player-state-badge').textContent=player.loaded?(player.paused?'Paused':'Playing'):'No movie';
    el('seek-slider').max=Math.max(1,Number(player.duration)||1);
    el('seek-slider').value=Number(player.timePos)||0;
    el('current-time').textContent=time(player.timePos);
    el('duration-time').textContent=time(player.duration);
    el('volume-slider').value=Number.isFinite(player.volume)?player.volume:100;
    el('volume-value').textContent=Math.round(el('volume-slider').value)+'%';
    el('audio-delay').value=Number.isFinite(player.audioDelay)?player.audioDelay:0;
    const playerArt=el('player-art');
    if(playerArt.dataset.id!==(item&&item.id||'')){playerArt.dataset.id=item&&item.id||'';art(item,playerArt);playerArt.appendChild(el('player-state-badge'))}
    const audio=el('audio-track');
    audio.textContent='';
    (player.audioTracks||[]).forEach(track=>audio.add(new Option((track.language||'Audio')+(track.title?' · '+track.title:'')+(track.channels?' · '+track.channels+'ch':''),track.id)));
    if(!audio.options.length)audio.add(new Option('Default audio',''));
    audio.value=String(player.selectedAudioTrackId||'');
    const subtitles=status.tvSubtitles||{};
    el('send-tv-subtitle').disabled=!subtitles.available||!!state.sendingSubtitle;
    if(!state.sendingSubtitle)el('tv-subtitle-status').textContent=subtitles.available?'TV movie: '+subtitles.movie:'Open a movie in the TV app and connect PC Audio.';
    const connected=!!(status.tvSession&&status.tvSession.connected);
    el('tv-dot').classList.toggle('connected',connected);
    el('tv-state').textContent=connected?'TV connected':'Waiting for TV';
    el('sync-state').textContent=status.tvVideo&&status.tvVideo.playbackAvailable?'TV stream active':'TV idle';
    const mirroring=!!(status.mirrorSync&&status.mirrorSync.captureRunning);
    el('mirror-badge').textContent=mirroring?'Mirroring now':'Not mirroring';
    el('start-mirror').disabled=mirroring;
    el('stop-mirror').disabled=!mirroring;
    if(status.streamOptions){el('bitrate').value=String(status.streamOptions.bitrateKbps||22000);el('fit-mode').value=status.streamOptions.fitMode||'contain';el('subtitle-delay').value=Number.isFinite(status.streamOptions.subtitleDelay)?status.streamOptions.subtitleDelay:0}
    renderSubs(item)
}
function options(){const subtitle=el('subtitle-track').value,result={bitrateKbps:Number(el('bitrate').value)||22000,fitMode:el('fit-mode').value,subtitlesEnabled:subtitle!=='off',subtitleStreamIndex:-1,externalSubtitlePath:'',subtitleDelay:Number(el('subtitle-delay').value)||0};if(subtitle.startsWith('embedded:'))result.subtitleStreamIndex=Number(subtitle.slice(9));if(subtitle.startsWith('external:'))result.externalSubtitlePath=subtitle.slice(9);return result}
async function openSelected(synced){if(!state.selected)return;el('movie-dialog').close();await run(()=>api.library.open(state.selected.id));view('player-view');if(synced)await run(()=>api.tv.startSynced({...options(),autoPlay:true}),'Synced playback started');else toast('Opened in MPV, paused and ready.')}
async function chooseFolder(){state.library=await run(()=>api.library.chooseRoot());renderLibrary()}
document.querySelectorAll('.nav').forEach(button=>button.onclick=()=>view(button.dataset.view));
el('choose-folder').onclick=chooseFolder;el('empty-choose-folder').onclick=chooseFolder;el('settings-choose-folder').onclick=chooseFolder;
el('launch-at-sign-in').onclick=async()=>{const enabled=!state.preferences.launchAtSignIn;state.preferences=await run(()=>api.settings.setLaunchAtSignIn(enabled),enabled?'CKast will launch at sign-in':'Launch at sign-in disabled');renderPreferences()};
el('refresh-library').onclick=async()=>{state.library=await run(()=>api.library.scan(),'Library refreshed');renderLibrary()};
el('library-search').oninput=event=>{state.query=event.target.value;renderLibrary()};
el('install-tools').onclick=async()=>{el('setup-progress-wrap').classList.remove('hidden');try{state.setup=await api.setup.install();state.library=await api.library.get();renderSetup();renderLibrary();toast('Playback tools are ready.')}catch(error){toast(error.message||String(error),true)}};
el('resume-button').onclick=async()=>{await run(()=>api.resume.restore(),'Session restored, paused where you left it');view('player-view')};
el('send-tv-subtitle').onclick=async()=>{state.sendingSubtitle=true;el('send-tv-subtitle').disabled=true;el('tv-subtitle-status').textContent='Choose a file, then wait for the TV to confirm…';try{const result=await api.tv.chooseSubtitle();if(!result.canceled)toast(result.name+' loaded on TV ('+result.cueCount+' cues)')}catch(error){toast(error.message||String(error),true)}finally{state.sendingSubtitle=false;renderStatus()}};
el('close-movie-dialog').onclick=()=>el('movie-dialog').close();el('open-paused').onclick=()=>openSelected(false);el('dialog-synced-play').onclick=()=>openSelected(true);
el('play-button').onclick=()=>run(()=>api.player.play());el('pause-button').onclick=()=>run(()=>api.player.pause());el('stop-button').onclick=()=>run(()=>api.player.stop(),'Playback stopped');
el('synced-play-button').onclick=()=>run(()=>api.tv.startSynced({...options(),autoPlay:true}),'Synced playback started');el('resync-button').onclick=()=>run(()=>api.tv.resync(),'TV resynchronized');
el('seek-slider').onchange=event=>run(()=>api.player.seek(Number(event.target.value),!(state.status&&state.status.player&&state.status.player.paused)));
el('volume-slider').oninput=event=>el('volume-value').textContent=event.target.value+'%';el('volume-slider').onchange=event=>run(()=>api.player.setVolume(Number(event.target.value)));
el('audio-track').onchange=event=>{if(event.target.value)run(()=>api.player.setAudioTrack(Number(event.target.value)))};
el('audio-delay').onchange=event=>run(()=>api.player.setAudioDelay(Number(event.target.value)));
el('apply-stream-settings').onclick=()=>run(()=>api.tv.setOptions(options()),'Picture settings applied');
el('start-mirror').onclick=()=>run(()=>api.mirror.start(),'Screen mirroring started');el('stop-mirror').onclick=()=>run(()=>api.mirror.stop(),'Screen mirroring stopped');
el('apply-latency').onclick=()=>run(()=>api.mirror.setLatency({enabled:true,targetSeconds:Number(el('mirror-latency').value)}),'Mirror latency updated');
api.app.onStatusChanged(status=>{state.status=status;renderStatus()});api.setup.onStatusChanged(setup=>{state.setup=setup;renderSetup()});api.library.onChanged(library=>{state.library=library;renderLibrary()});
(async()=>{try{const overview=await api.app.getOverview();state.setup=overview.setup;state.library=overview.library;state.resume=overview.resume;state.preferences=overview.preferences||state.preferences;state.status=await api.app.getStatus();renderSetup();renderResume();renderPreferences();renderLibrary();renderStatus()}catch(error){toast('CKast could not finish opening: '+(error.message||String(error)),true)}})();
