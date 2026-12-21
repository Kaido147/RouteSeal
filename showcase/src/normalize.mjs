import {execFileSync} from 'node:child_process';
import {renameSync} from 'node:fs';

const master = 'output/routeseal-showcase-final.mp4';
const temp = 'output/normalized.mp4';
function pixelFormat(file) {
  return JSON.parse(execFileSync('ffprobe', [
    '-v','error','-select_streams','v:0','-show_entries','stream=pix_fmt',
    '-of','json',file
  ], {encoding:'utf8'})).streams[0].pix_fmt;
}

// Remotion's JPEG pipeline may flag full-range 4:2:0 despite the CLI pixel format.
if (pixelFormat(master) === 'yuvj420p') {
  execFileSync('ffmpeg', [
    '-v','error','-y','-i', master,
    '-vf','scale=in_range=full:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p',
    '-c:v','libx264','-preset','fast','-crf','14','-pix_fmt','yuv420p',
    '-color_range','tv','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709',
    '-c:a','copy','-movflags','+faststart',temp
  ], {stdio:'inherit'});
  if (pixelFormat(temp) !== 'yuv420p') throw Error('Unexpected output pixel format');
  renameSync(temp,master);
}
if (pixelFormat(master) !== 'yuv420p') throw Error('Unexpected master pixel format');

// Remove AAC padding beyond the 1,620-frame picture and leave headroom for encoding.
execFileSync('ffmpeg', [
  '-v','error','-y','-i',master,'-map_metadata','-1','-c:v','copy',
  '-af','atrim=end=54,volume=0.45dB,alimiter=limit=0.81:level=false:latency=true',
  '-c:a','aac','-b:a','256k','-movflags','+faststart',temp
], {stdio:'inherit'});
renameSync(temp,master);
