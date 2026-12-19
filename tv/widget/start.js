// Local signed entry point for a personal TV. Keep login on Cinevo's own HTTPS origin.
const site = 'https://cinevo.dangto1008.workers.dev/tv.html';
const retry = document.querySelector('button');
const message = document.getElementById('status');
try {
  tizen.tvinputdevice.registerKeyBatch(['MediaPlayPause','MediaPlay','MediaPause','MediaRewind','MediaFastForward']);
} catch (_) { /* Arrow, Enter and Return are standard keys. */ }
document.addEventListener('keydown', e => {
  if (e.keyCode === 10009) tizen.application.getCurrentApplication().exit();
});
function fail() {
  message.textContent = 'Chưa mở được Cinevo TV. Kiểm tra kết nối và bản web tại ' + site;
  retry.hidden = false;
  retry.focus();
}
function start() {
  retry.hidden = true;
  message.textContent = 'Đang kết nối…';
  setTimeout(fail, 12000);
  try { location.replace(site); } catch (_) { fail(); }
}
retry.onclick = start;
start();
