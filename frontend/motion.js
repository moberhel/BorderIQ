// BorderIQ motion: action → acknowledgement → result.
// Visual direction: unslop by Damir Sokolovsky (@heydamir), CC BY 4.0.
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const motionEase = 'cubic-bezier(.22,1,.36,1)';
const motionCounters = new WeakMap();
function animateUI(el, frames, duration=260) {
  if (!el?.animate) return null;
  // Runtime preference is read for every action, including changes made while open.
  const safeFrames = reducedMotion.matches ? frames.map(f => ({opacity:f.opacity ?? 1})) : frames;
  return el.animate(safeFrames,{duration:reducedMotion.matches ? 100 : duration,easing:motionEase});
}
// Closed-form, highly damped step. The same response drives each sampled spring.
function springStep(t, frequency=26, damping=.98) {
  if(t<=0)return 0;
  const d=Math.sqrt(1-damping*damping), w=frequency*d;
  return 1-Math.exp(-damping*frequency*t)*(Math.cos(w*t)+damping/d*Math.sin(w*t));
}
function springFrames(from,to,write,duration=340) {
  let raf=0,start=null,cancelled=false;
  if(reducedMotion.matches){write(to);return ()=>{};}
  const tick=now=>{if(cancelled)return;start??=now;const t=(now-start)/1000;write(from+(to-from)*springStep(t));if(now-start<duration)raf=requestAnimationFrame(tick);else write(to);};
  raf=requestAnimationFrame(tick);return ()=>{cancelled=true;cancelAnimationFrame(raf);};
}
function enter(el) {return animateUI(el,[{opacity:0,transform:'translateY(8px)'},{opacity:1,transform:'none'}],300);}
function enterAll(nodes) { /* Data lists stay immediate; the content carries the hierarchy. */ }
function exit() {return Promise.resolve();}
const contentVersions=new WeakMap();
async function swapContent(el,html) {
  const version=(contentVersions.get(el)||0)+1;contentVersions.set(el,version);
  const out=animateUI(el,[{opacity:1,filter:'blur(0)'},{opacity:0,filter:'blur(3px)'}],100);
  await out?.finished.catch(()=>{});
  if(contentVersions.get(el)!==version)return;
  el.innerHTML=html;
  animateUI(el,[{opacity:0,filter:'blur(3px)',transform:'translateY(4px)'},{opacity:1,filter:'blur(0)',transform:'none'}],220);
}
function countTo(el,value,format=(n)=>new Intl.NumberFormat().format(Math.round(n))) {
  const previous=motionCounters.get(el);previous?.cancel?.();
  const state={value:previous?.value??0};motionCounters.set(el,state);
  state.cancel=springFrames(state.value,value,n=>{state.value=n;el.textContent=format(n);});
}
function liquidIndicator(container) {
  const marker=document.createElement('span');marker.className='liquid-ind';marker.setAttribute('aria-hidden','true');container.prepend(marker);
  let left=0,right=0,top=0,height=0,ready=false,cancelLeft,cancelRight;
  function draw(){marker.style.transform=`translate(${left}px,${top}px)`;marker.style.width=`${Math.max(0,right-left)}px`;marker.style.height=`${height}px`;}
  function moveTo(target,{jump=false}={}) {
    if(!target)return;
    cancelLeft?.();cancelRight?.();
    const next=target.offsetLeft,end=next+target.offsetWidth;top=target.offsetTop;height=target.offsetHeight;
    if(!ready||jump||reducedMotion.matches){left=next;right=end;ready=true;draw();return;}
    // Leading and trailing edges settle independently, preserving continuity on reversal.
    const forward=next>=left;
    const edge=(from,to,set,w)=>{let first=null,raf;const tick=now=>{first??=now;set(from+(to-from)*springStep((now-first)/1000,w));draw();if(now-first<320)raf=requestAnimationFrame(tick);else{set(to);draw();}};raf=requestAnimationFrame(tick);return ()=>cancelAnimationFrame(raf);};
    cancelLeft=edge(left,next,v=>left=v,forward?24:34);cancelRight=edge(right,end,v=>right=v,forward?34:24);
  }
  const observer=typeof ResizeObserver==='function'?new ResizeObserver(()=>moveTo(container.querySelector('.active'),{jump:true})):null;observer?.observe(container);
  return {moveTo};
}
function revealChart(el) {
  if(!el)return;
  el.querySelectorAll('meter').forEach((meter,i)=>{meter.title=`${meter.getAttribute('aria-label')}: ${meter.value} of ${meter.max}`;if(!reducedMotion.matches&&meter.animate)meter.animate([{clipPath:'inset(0 100% 0 0)'},{clipPath:'inset(0 0% 0 0)'}],{duration:380,delay:i*40,easing:motionEase});});
}
function rubberSlider(input) {
  const preview=document.querySelector('#fx-preview');let held=false,start=0,position=0,cancel;
  input.addEventListener('pointerdown',e=>{held=true;start=e.clientX;cancel?.();});
  document.addEventListener('pointermove',e=>{
    if(!held||!preview||reducedMotion.matches)return;
    const r=input.getBoundingClientRect(),over=e.clientX<r.left?e.clientX-r.left:e.clientX>r.right?e.clientX-r.right:0;
    position=Math.sign(over)*Math.min(12,Math.sqrt(Math.abs(over)));
    preview.style.transform=`translateX(${position}px)`;
  });
  const release=()=>{if(!held)return;held=false;cancel=springFrames(position,0,x=>{if(preview)preview.style.transform=`translateX(${x}px)`;});};
  document.addEventListener('pointerup',release);document.addEventListener('pointercancel',release);window.addEventListener('blur',release);
}
const motionIcons={check:'<svg class="motion-symbol" viewBox="0 0 20 20" aria-hidden="true"><path d="m4 10 4 4 8-8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',error:'<svg class="motion-symbol" viewBox="0 0 20 20" aria-hidden="true"><path d="m5 5 10 10M15 5 5 15" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>'};
async function morphButton(btn,fn) {
  btn=btn?.closest?.('button')||btn;if(!btn)return fn();if(btn.dataset.phase==='loading')return;
  const label=btn.innerHTML,oldWidth=btn.getBoundingClientRect().width;
  btn.disabled=true;btn.setAttribute('aria-busy','true');btn.dataset.phase='loading';
  btn.innerHTML='<span class="motion-shape"><span class="motion-spinner" aria-hidden="true"></span><span>Working…</span></span>';
  btn.style.minWidth=`${oldWidth}px`;animateUI(btn,[{borderRadius:'8px',transform:'scale(.96)'},{borderRadius:'20px',transform:'scale(1)'}],240);
  let result;
  try {result=await fn();btn.dataset.phase='success';btn.innerHTML=`<span class="motion-shape">${motionIcons.check}<span>Done</span></span>`;}
  catch(error){btn.dataset.phase='error';btn.innerHTML=`<span class="motion-shape">${motionIcons.error}<span>Try again</span></span>`;throw error;}
  finally {
    btn.removeAttribute('aria-busy');
    if(btn.isConnected){const a=animateUI(btn,[{opacity:.4,filter:'blur(3px)'},{opacity:1,filter:'blur(0)'}],220);await a?.finished.catch(()=>{});btn.innerHTML=label;btn.disabled=false;btn.style.minWidth='';delete btn.dataset.phase;}
  }
  return result;
}
function makeToaster(el) {
  el.hidden=false;let version=0;
  return(message,type='')=>{
    version++;el.dataset.type=type;el.replaceChildren();
    const text=document.createElement('span');text.textContent=message;el.append(text);
    const close=document.createElement('button');close.type='button';close.textContent='Dismiss notification';close.onclick=async()=>{const v=version,a=animateUI(el,[{opacity:1,transform:'translateY(0)'},{opacity:0,transform:'translateY(8px)'}],150);await a?.finished.catch(()=>{});if(v===version)el.replaceChildren();};el.append(close);
    animateUI(el,[{opacity:0,transform:'translateY(12px)',filter:'blur(3px)'},{opacity:1,transform:'none',filter:'blur(0)'}],300);
  };
}
function commandPalette(getCommands) {
  const dialog=document.createElement('dialog');dialog.setAttribute('aria-labelledby','command-title');
  dialog.innerHTML='<h2 id="command-title">Find an action</h2><button class="btn" data-close>Close search</button><label>Search actions<input type="search" name="action_search" autocomplete="off"></label><p role="status" data-count></p><div class="command-list"></div>';
  document.body.append(dialog);const input=dialog.querySelector('input'),list=dialog.querySelector('.command-list');let trigger;
  function render(){list.replaceChildren();const commands=getCommands().filter(c=>(c.label+' '+(c.keywords||'')).toLowerCase().includes(input.value.toLowerCase()));dialog.querySelector('[data-count]').textContent=commands.length?`${commands.length} actions`:'No matching actions. Try another search.';commands.forEach(c=>{const button=document.createElement('button');button.type='button';button.className='btn';button.textContent=c.label;button.onclick=()=>{dialog.close();c.run();};list.append(button);});}
  function show(){trigger=document.activeElement;input.value='';render();dialog.showModal();input.focus();animateUI(dialog,[{opacity:0,transform:'translateY(12px) scale(.98)',filter:'blur(3px)'},{opacity:1,transform:'none',filter:'blur(0)'}],300);}
  dialog.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();dialog.close();}});
  dialog.querySelector('[data-close]').onclick=()=>dialog.close();input.addEventListener('input',render);dialog.addEventListener('close',()=>trigger?.isConnected&&trigger.focus());
  document.addEventListener('keydown',e=>{if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){e.preventDefault();dialog.open?dialog.close():show();}});
  return {show};
}
