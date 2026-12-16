'use strict';
const file = document.getElementById('file'), send = document.getElementById('send');
const result = document.getElementById('result');
let available = false, busy = false, mediaId = null;
const delay = document.getElementById('delay'), delayStatus = document.getElementById('delay-status');
function updateButton() { send.disabled = busy || !available || !file.files.length; document.getElementById('timing').disabled = busy || !available; }
async function poll() {
    try {
        const response = await fetch('/subtitles/status');
        const status = await response.json();
        if (!response.ok) throw Error(status.error);
        available = status.available;
        if (status.mediaId !== mediaId) { mediaId = status.mediaId; delay.value = status.delaySeconds || 0; }
        if (!busy) delayStatus.textContent = 'Confirmed delay: ' + (status.delaySeconds || 0) + ' s';
        document.getElementById('connection').textContent = available ? 'TV connected · Ready for subtitles' : status.connected ? 'TV connected · Open a movie on the TV' : 'Waiting for TV · Connect PC Audio in the TV settings';
        document.getElementById('movie').textContent = status.movie || '';
        document.getElementById('auto-subs').textContent = describeAuto(status.autoSubtitles);
    } catch (_) {
        available = false;
        document.getElementById('connection').textContent = 'Server unavailable · Run start-advanced on this PC';
        document.getElementById('movie').textContent = '';
    }
    updateButton();
    setTimeout(poll, 1500);
}
const TRACK_STATES = { queued: 'waiting', sending: 'sending', waiting: 'TV not ready, retrying', loaded: 'on TV', failed: 'failed' };
function describeAuto(auto) {
    if (!auto || auto.state === 'idle') return '';
    if (auto.state === 'collecting') return 'Finding English/Hindi subtitles on this PC. The first time for a movie can take a minute.';
    if (auto.state === 'failed') return 'Could not read subtitles on this PC: ' + (auto.error || 'unknown error');
    if (!auto.tracks.length) return 'No English or Hindi subtitles found on this PC for this movie.';
    return 'In the TV subtitle menu: ' + auto.tracks.map(track => track.label + ' (' + (TRACK_STATES[track.state] || track.state) + ')').join(', ');
}
file.addEventListener('change', () => { result.textContent = ''; updateButton(); });
document.getElementById('form').addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || !available || !file.files.length) return;
    const selected = file.files[0];
    result.className = '';
    if (!/\.srt$/i.test(selected.name) || selected.size > 2 * 1024 * 1024) {
        result.className = 'error'; result.textContent = 'Choose an SRT file no larger than 2 MB.'; return;
    }
    busy = true; updateButton(); result.textContent = 'Sending… Waiting for the TV to confirm.';
    try {
        const response = await fetch('/subtitles/send', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Subtitle-Name': encodeURIComponent(selected.name) }, body: selected });
        const data = await response.json();
        if (!response.ok) throw Error(data.error || 'Subtitle transfer failed.');
        delay.value = 0;
        result.textContent = data.name + ' loaded on TV · ' + data.cueCount + ' cues.\nFind it under PC: ' + data.name + ' in the TV subtitle menu.';
    } catch (err) { result.className = 'error'; result.textContent = err.message + ' You can try sending again.'; }
    finally { busy = false; updateButton(); }
});
poll();

async function applyDelay(value) {
    if (busy || !available) return;
    const seconds = Number(value);
    if (value === '' || !Number.isFinite(seconds) || Math.abs(seconds) > 60) {
        delayStatus.textContent = 'Enter a delay between -60 and 60 seconds.'; return;
    }
    busy = true; updateButton(); delayStatus.textContent = 'Applying on TV�';
    try {
        const response = await fetch('/subtitles/delay', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ delaySeconds: seconds }) });
        const data = await response.json();
        if (!response.ok) throw Error(data.error || 'Delay failed.');
        delay.value = data.delaySeconds;
        result.className = '';
        result.textContent = 'TV subtitle delay: ' + data.delaySeconds + ' s';
    } catch (err) { result.className = 'error'; result.textContent = err.message; }
    finally { busy = false; updateButton(); }
}
document.getElementById('apply-delay').onclick = () => applyDelay(delay.value);
document.getElementById('earlier').onclick = () => applyDelay(Math.round((Number(delay.value) - 0.1) * 1000) / 1000);
document.getElementById('later').onclick = () => applyDelay(Math.round((Number(delay.value) + 0.1) * 1000) / 1000);
document.getElementById('reset-delay').onclick = () => applyDelay(0);
