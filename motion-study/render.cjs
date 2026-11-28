// npm install playwright; npx playwright install chromium. ffmpeg must be on PATH.
// Deterministic 240 Hz samples → 4-sample temporal blend → 60 fps.
const {chromium}=require('playwright'),fs=require('fs'),path=require('path'),{spawn,execFileSync}=require('child_process'),{once}=require('events');
const root=path.resolve(__dirname,'..'),out=__dirname,tmp=process.env.MOTION_TEMP||'/tmp/borderiq-motion-frames';fs.mkdirSync(tmp,{recursive:true});
(async()=>{const browser=await chromium.launch({headless:true});const page=await browser.newPage({viewport:{width:1440,height:1440},deviceScaleFactor:1});await page.goto('file://'+root+'/frontend/motion-demo.html?render');await page.evaluate(()=>document.fonts.ready);
// Seek in arbitrary order and verify identical frames at the loop boundary.
await page.evaluate(()=>seek(0));const first=await page.screenshot();await page.evaluate(()=>seek(8.7));await page.evaluate(()=>seek(14));const last=await page.screenshot();if(!first.equals(last))throw Error('Loop endpoints differ');console.log('Loop endpoints pixel-identical');
for(let beat=0;beat<28;beat++){await page.evaluate(t=>seek(t),beat*.5+.23);await page.screenshot({path:path.join(tmp,`beat-${String(beat).padStart(2,'0')}.png`)});}
execFileSync('ffmpeg',['-v','error','-framerate','1','-i',tmp+'/beat-%02d.png','-vf','scale=288:288,tile=7x4','-frames:v','1','-y',out+'/beat-contact-sheet.jpg']);console.log('Beat sheet rendered');
if(process.argv.includes('--beats-only')){await browser.close();return;}
const audio=process.env.MOTION_AUDIO||'/tmp/borderiq-film-audio.m4a';
const ff=spawn('ffmpeg',['-v','warning','-f','image2pipe','-framerate','240','-vcodec','mjpeg','-i','pipe:0','-i',audio,'-vf',"tmix=frames=4:weights='1 1 1 1',select='not(mod(n,4))',setpts=N/(60*TB)",'-r','60','-c:v','libx264','-preset','fast','-crf','18','-pix_fmt','yuv420p','-c:a','aac','-b:a','192k','-t','14','-movflags','+faststart','-y',out+'/borderiq-motion.mp4'],{stdio:['pipe','ignore','inherit']});
const completed=once(ff,'close');
for(let i=0;i<3360;i++){await page.evaluate(t=>seek(t),i/240);const frame=await page.screenshot({type:'jpeg',quality:94});if(!ff.stdin.write(frame))await once(ff.stdin,'drain');if(i%240===0)console.log(`Rendered ${i/240}/14 seconds`);}
ff.stdin.end();const [code]=await completed;if(code)throw Error('ffmpeg failed '+code);await browser.close();console.log('Rendered borderiq-motion.mp4');})().catch(e=>{console.error(e);process.exit(1)});
