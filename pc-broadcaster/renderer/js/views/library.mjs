// Library: the movie folder as a contact sheet of its own frames. Movies too
// heavy for Wi-Fi stay in the list, marked "Play from USB".

import { h, icon, setText, show, syncList, setData, setAttr } from '../dom.mjs';
import { play, reducedMotion, EASE_EXIT } from '../motion.mjs';
import * as model from '../model.mjs';
import * as format from '../format.mjs';

const FILTERS = [
    { id: 'all', label: 'All' },
    { id: 'stream', label: 'Streams over Wi-Fi' },
    { id: 'usb', label: 'Play from USB' }
];

export function createLibrary(ctx) {
    const root = document.getElementById('view-library');
    const summary = h('p', { class: 'lede' });
    const chooseFolder = h('button', { class: 'btn', type: 'button' }, icon('folder'), 'Change folder');
    const rescan = h('button', { class: 'btn', type: 'button' }, icon('refresh-cw'), 'Rescan');
    const head = h('div', { class: 'page-head' },
        h('div', {}, h('h1', { class: 'page-title', id: 'library-heading' }, 'Library'), summary),
        h('div', { class: 'page-actions' }, chooseFolder, rescan));

    const filterButtons = FILTERS.map((filter) => h('button', { type: 'button', 'aria-pressed': 'false', dataset: { filter: filter.id } },
        h('span', {}, filter.label), h('span', { class: 'count' })));
    const segmented = h('div', { class: 'segmented', role: 'group', 'aria-label': 'Show' }, filterButtons);
    const search = h('input', { class: 'field', type: 'search', placeholder: 'Search', 'aria-label': 'Search movies', autocomplete: 'off', spellcheck: 'false' });
    const tools = h('div', { class: 'library-tools' }, segmented,
        h('label', { class: 'search' }, icon('search'), search, h('kbd', {}, '/')));
    const scanLine = h('div', { class: 'scan-line', hidden: true, 'aria-hidden': 'true' });
    const notice = h('div', { hidden: true });
    const errors = h('details', { class: 'library-errors', hidden: true });
    const grid = h('ul', { class: 'sheet-grid', 'aria-label': 'Movies' });
    const empty = h('div', { hidden: true });

    root.append(head, tools, scanLine, notice, errors, grid, empty);

    const sheet = document.getElementById('movie-sheet');
    let lastState = null;

    function card() {
        const image = h('img', { alt: '', decoding: 'async', loading: 'lazy', draggable: 'false' });
        const frame = h('div', { class: 'movie-frame' }, image);
        const button = h('button', { class: 'movie', type: 'button' },
            frame, h('span', { class: 'movie-title' }), h('span', { class: 'meta' }));
        const item = h('li', {}, button);
        button.addEventListener('click', () => openSheet(item.dataset.key));
        image.addEventListener('error', () => { image.hidden = true; frame.querySelector('.blank') || frame.prepend(h('div', { class: 'blank' }, button.dataset.title || '')); });
        return item;
    }

    function updateCard(row, item) {
        const button = row.firstElementChild;
        button.dataset.title = item.title;
        const image = button.querySelector('img');
        const frame = button.querySelector('.movie-frame');
        if (item.artwork) {
            if (image.getAttribute('src') !== item.artwork) { image.hidden = false; image.src = item.artwork; }
            const blank = frame.querySelector('.blank');
            if (blank && !image.hidden) blank.remove();
        } else {
            image.hidden = true;
            image.removeAttribute('src');
            if (!frame.querySelector('.blank')) frame.prepend(h('div', { class: 'blank' }, item.title));
        }
        const title = button.querySelector('.movie-title');
        if (title.dataset.text !== item.title + item.year) {
            title.dataset.text = item.title + item.year;
            title.replaceChildren(item.title, item.year ? h('span', { class: 'year' }, ' ' + item.year) : null);
        }
        setText(button.querySelector('.meta'), item.meta);
        let tag = frame.querySelector('.usb-tag');
        if (item.overLimit && !tag) frame.append(tag = h('span', { class: 'usb-tag' }, icon('usb'), 'Play from USB'));
        if (!item.overLimit && tag) tag.remove();
        setAttr(button, 'aria-label', item.title + (item.year ? ' (' + item.year + ')' : '') + ', ' + item.meta + (item.overLimit ? ', play from USB' : ''));
    }

    // ------------------------------------------------------------ sheet

    function fact(title, lines, note) {
        return h('div', {}, h('h3', {}, title), h('ul', {}, lines.map((line) => h('li', {}, line))), note ? h('p', { class: 'note' }, note) : null);
    }

    function openSheet(id) {
        const state = ctx.getState();
        const item = (state.library.items || []).find((entry) => entry.id === id);
        if (!item) return;
        const cardView = model.libraryCard(item);
        const how = model.howToWatch(item, state.library.maxMbps || state.meta.maxMbps || 25);
        const subtitles = model.movieSubtitles(item);
        const audio = item.audioTracks.length
            ? item.audioTracks.map((track) => [track.language || 'Unknown language', format.channels(track.channels), format.codec(track.codec)].filter(Boolean).join(' · '))
            : ['Not known yet'];
        const close = h('button', { class: 'btn', type: 'button', on: { click: () => closeSheet() } }, 'Close');
        const reveal = h('button', { class: 'btn', type: 'button', on: { click: () => ctx.run(() => ctx.bridge.library.reveal(item.id)) } }, icon('folder-open'), 'Show in folder');
        sheet.replaceChildren(
            h('div', { class: 'sheet-art' }, item.artwork ? h('img', { src: item.artwork, alt: '' }) : null),
            h('div', { class: 'sheet-body' },
                h('div', {},
                    h('h2', { class: 'sheet-title', id: 'sheet-title' }, cardView.title, cardView.year ? h('span', { class: 'year' }, ' ' + cardView.year) : null),
                    h('p', { class: 'meta' }, [format.runtime(item.duration), item.picture, item.videoCodec ? format.codec(item.videoCodec) : '', format.mbps(item.mbps), format.bytes(item.sizeBytes)].filter(Boolean).join(' · ')),
                    h('p', { class: 'sheet-file' }, item.relativePath)),
                h('div', { class: 'callout', dataset: { tone: how.route === 'usb' ? 'lamp' : '' } },
                    icon(how.route === 'usb' ? 'usb' : 'laptop'),
                    h('div', {}, h('strong', {}, how.title), how.text)),
                h('div', { class: 'sheet-facts' },
                    fact('Sound', audio),
                    fact('Subtitles', subtitles.lines, subtitles.note)),
                h('div', { class: 'sheet-actions' }, reveal, close)));
        if (!sheet.open) {
            sheet.showModal();
            play(sheet, [{ opacity: 0, transform: 'translateY(8px) scale(0.98)' }, { opacity: 1, transform: 'none' }], { duration: 240 });
        }
        close.focus();
    }

    function closeSheet() {
        if (!sheet.open) return;
        if (reducedMotion()) { sheet.close(); return; }
        const fade = sheet.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(4px)' }], { duration: 150, easing: EASE_EXIT });
        fade.finished.then(() => sheet.close()).catch(() => sheet.close());
    }

    sheet.addEventListener('cancel', (event) => { event.preventDefault(); closeSheet(); });
    sheet.addEventListener('click', (event) => { if (event.target === sheet) closeSheet(); });

    // ------------------------------------------------------------ events

    filterButtons.forEach((button) => button.addEventListener('click', () => ctx.setUi({ libraryFilter: button.dataset.filter })));
    search.addEventListener('input', () => ctx.setUi({ libraryQuery: search.value }));
    search.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && search.value) { event.stopPropagation(); search.value = ''; ctx.setUi({ libraryQuery: '' }); }
        if (event.key === 'ArrowDown') { const first = grid.querySelector('.movie'); if (first) { event.preventDefault(); first.focus(); } }
    });
    chooseFolder.addEventListener('click', () => ctx.run(() => ctx.bridge.library.chooseRoot()).then((library) => { if (library) ctx.setLibrary(library); }));
    rescan.addEventListener('click', () => ctx.run(() => ctx.bridge.library.scan(), { success: 'Library rescanned' }).then((library) => { if (library) ctx.setLibrary(library); }));

    // Arrow keys move through the contact sheet.
    grid.addEventListener('keydown', (event) => {
        const cards = Array.from(grid.querySelectorAll('.movie'));
        const index = cards.indexOf(document.activeElement);
        if (index < 0) return;
        const columns = Math.max(1, Math.round(grid.clientWidth / (cards[0].getBoundingClientRect().width + 16)));
        const moves = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns, ArrowUp: -columns, Home: -index, End: cards.length - 1 - index };
        if (!(event.key in moves)) return;
        event.preventDefault();
        const next = cards[Math.max(0, Math.min(cards.length - 1, index + moves[event.key]))];
        if (event.key === 'ArrowUp' && index < columns) { search.focus(); return; }
        next.focus();
        next.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
    });

    // ------------------------------------------------------------ render

    function renderNotice(state) {
        const toolsView = model.tools(state.tools);
        if (toolsView.libraryBlocked) {
            notice.hidden = false;
            notice.className = 'callout';
            notice.dataset.tone = 'lamp';
            const key = 'tools' + toolsView.command + toolsView.managed;
            if (notice.dataset.key !== key) {
                notice.dataset.key = key;
                const action = toolsView.managed
                    ? h('button', { class: 'btn primary', type: 'button', on: { click: () => ctx.run(() => ctx.bridge.tools.install(), { success: 'Playback tools are ready' }).then((next) => { if (next && next.items) ctx.setTools(next); }) } }, 'Install playback tools')
                    : h('button', { class: 'btn', type: 'button', on: { click: () => ctx.run(() => ctx.bridge.tools.check()).then((next) => { if (next) ctx.setTools(next); }) } }, icon('refresh-cw'), 'Check again');
                notice.replaceChildren(icon('triangle-alert'), h('div', {},
                    h('strong', {}, 'CKast needs FFprobe to read your movies'),
                    toolsView.managed ? 'It comes with the playback tools CKast installs once.' : 'FFprobe comes with FFmpeg. Install it, then check again.',
                    h('div', { class: 'callout-actions' },
                        toolsView.command ? h('div', { class: 'command' }, h('code', {}, toolsView.command),
                            h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Copy the command', on: { click: () => ctx.copy(toolsView.command, 'Command copied') } }, icon('copy'))) : null,
                        action)));
            }
            return true;
        }
        notice.hidden = true;
        notice.dataset.key = '';
        return false;
    }

    return {
        update(state) {
            lastState = state;
            const library = state.library || { items: [], errors: [] };
            const { cards, counts } = model.libraryCards(library, { query: state.ui.libraryQuery, filter: state.ui.libraryFilter });
            const toolsView = model.tools(state.tools);
            setText(summary, toolsView.libraryBlocked
                ? 'Can’t read the movies in ' + library.root + ' yet'
                : library.scanning
                    ? 'Reading your movies in ' + library.root
                    : format.plural(counts.all, 'movie', 'movies') + ' in ' + library.root);
            show(tools, counts.all > 0);
            filterButtons.forEach((button) => {
                setAttr(button, 'aria-pressed', String(button.dataset.filter === state.ui.libraryFilter));
                setText(button.querySelector('.count'), String(counts[button.dataset.filter]));
            });
            show(scanLine, !!library.scanning);
            rescan.disabled = !!library.scanning;
            const blocked = renderNotice(state);
            show(errors, !blocked && library.errors && library.errors.length > 0);
            if (library.errors && library.errors.length) {
                const key = library.errors.join('|');
                if (errors.dataset.key !== key) {
                    errors.dataset.key = key;
                    errors.replaceChildren(
                        h('summary', {}, format.plural(library.errors.length, 'file couldn’t be read', 'files couldn’t be read')),
                        h('ul', {}, library.errors.slice(0, 20).map((error) => h('li', {}, error))));
                }
            }
            syncList(grid, cards, (item) => item.id, card, updateCard);
            const isEmpty = !blocked && !library.scanning && counts.all === 0;
            show(grid, cards.length > 0);
            show(empty, isEmpty || (counts.all > 0 && cards.length === 0));
            if (isEmpty) {
                const key = 'empty' + library.root;
                if (empty.dataset.key !== key) {
                    empty.dataset.key = key;
                    empty.className = 'library-empty';
                    empty.replaceChildren(
                        h('h2', {}, 'No movies here yet'),
                        h('p', {}, 'Put movies in ', h('span', { class: 'mono-path' }, library.root), '. Folders inside it are fine, and a poster saved with the same name as the movie shows up here.'),
                        h('div', { class: 'page-actions' },
                            h('button', { class: 'btn primary', type: 'button', on: { click: () => ctx.run(() => ctx.bridge.library.openRoot()) } }, icon('folder-open'), 'Open folder'),
                            h('button', { class: 'btn', type: 'button', on: { click: () => chooseFolder.click() } }, icon('folder'), 'Choose another folder')));
                }
            } else if (counts.all > 0 && cards.length === 0) {
                const key = 'none' + state.ui.libraryQuery + state.ui.libraryFilter;
                if (empty.dataset.key !== key) {
                    empty.dataset.key = key;
                    empty.className = 'lede';
                    empty.replaceChildren('Nothing matches “' + (state.ui.libraryQuery || '') + '”.');
                }
            }
        },
        focusSearch() {
            search.focus();
            search.select();
        },
        closeSheet
    };
}
