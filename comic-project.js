const layouts = {
    single: { label: 'Single panel', columns: 1, rows: 1 },
    across: { label: 'Two across', columns: 2, rows: 1 },
    stacked: { label: 'Two stacked', columns: 1, rows: 2 },
    strip: { label: 'Three-panel strip', columns: 3, rows: 1 },
    grid: { label: 'Four-panel grid', columns: 2, rows: 2 },
    six: { label: 'Six-panel grid', columns: 2, rows: 3 }
};

const workspaceNav = document.querySelector('#workspace-nav');
const layoutPaper = document.querySelector('#layout-paper');
const layoutContext = layoutPaper.getContext('2d');
const layoutName = document.querySelector('#layout-page-name');
const layoutFrameName = document.querySelector('#layout-frame-name');
let layoutSelection = 0;
let layoutPlot;
let layoutDrag;
const editStatus = document.querySelector('#edit-status');
const devicePanel = document.querySelector('#device-panel');
const layoutChoices = document.querySelector('#layout-choices');
const fileInput = document.querySelector('#project-file');
const keyboard = document.querySelector('#touch-keyboard');
const entryValue = document.querySelector('#entry-value');
let deviceScreen = null;
let entry;
let keyboardMode;
let upperCase;
let confirmAction;
let confirmReturn;
const makePage = () => ({ title: '', layout: 'single', frames: [] });
let project = { version: 1, pages: [makePage()], page: 0, frame: 0 };
let saveTimer;
let database;
let writes = Promise.resolve();
let saveGeneration = 0;
const histories = new Map();

function currentPage() {
    return project.pages[project.page];
}

function frameCount(page = currentPage()) {
    const { columns, rows } = layouts[page.layout];
    return columns * rows;
}

function hasFrame(frame) {
    return Boolean(frame?.ink || frame?.tone);
}

function storeFrame() {
    if (!screen) return;
    const frames = currentPage().frames;
    const frame = frames[project.frame] ?? (frames[project.frame] = {});
    if (frame.dirty) {
        frame.ink = ink.some(pixel => pixel !== E) ? ink.slice() : null;
        frame.tone = tone.some(pixel => pixel !== E) ? tone.slice() : null;
        delete frame.dirty;
    }
}

function frameHistory(frame = currentPage().frames[project.frame]) {
    if (!histories.has(frame)) {
        if (histories.size >= 8) histories.delete(histories.keys().next().value);
        histories.set(frame, { undo: [], redo: [] });
    }
    return histories.get(frame);
}

function loadFrame() {
    const frames = currentPage().frames;
    const frame = frames[project.frame] ?? (frames[project.frame] = {});
    ink.fill(E);
    tone.fill(E);
    if (frame.ink) ink.set(frame.ink);
    if (frame.tone) tone.set(frame.tone);
    selected = false;
    mask.fill(0);
    last = null;
    zoom = 1;
    vx = vy = 0;
}

function openFrame(page, frame) {
    storeFrame();
    project.page = page;
    project.frame = frame;
    loadFrame();
    syncWorkspace();
    scheduleSave();
    render();
}

function positionDevice() {
    const rect = canvas.getBoundingClientRect();
    const scale = rect.width / 1280;
    devicePanel.style.transform = 'translate(' + (rect.left + 22 * scale) + 'px,' +
        (rect.top + 95 * scale) + 'px) scale(' + scale + ')';
    workspaceNav.style.transform = 'translate(' + (rect.left + 1009 * scale) + 'px,' +
        (rect.top + 389 * scale) + 'px) scale(' + scale + ')';
}

function showDeviceScreen(name) {
    deviceScreen = name;
    devicePanel.hidden = !name;
    workspaceNav.inert = Boolean(name);
    toolPanel.inert = Boolean(name);
    for (const section of devicePanel.children) section.hidden = section.id !== name + '-screen';
    if (name) {
        spaceHeld = false;
        positionDevice();
        const section = document.querySelector('#' + name + '-screen');
        section.scrollTop = 0;
        if (name === 'layout') renderLayoutEditor();
        section.querySelector('button')?.focus({ preventScroll: true });
    }
}

function confirmOnDevice(title, message, label, action) {
    confirmReturn = deviceScreen;
    confirmAction = action;
    document.querySelector('#confirm-title').textContent = title;
    document.querySelector('#confirm-message').textContent = message;
    document.querySelector('#confirm-apply').textContent = label;
    showDeviceScreen('confirm');
}

function afterDrafts(action) {
    if (textDraft || bubbleDraft) {
        confirmOnDevice('Unplaced artwork', 'Discard the unplaced text or bubble?', 'Discard', () => {
            textDraft = bubbleDraft = null;
            captionText = '';
            action();
        });
    } else {
        action();
    }
}

function requestFrame(page, frame) {
    afterDrafts(() => openFrame(page, frame));
}

function editLabel(page, index) {
    return page.title || 'Page ' + (index + 1);
}

function syncWorkspace() {
    workspaceNav.hidden = !screen || Boolean(textDraft || bubbleDraft);
    if (!screen) return;
    positionDevice();
    document.querySelector('#frame-counter').textContent = 'Frame ' + (project.frame + 1) + ' / ' + frameCount();
    document.querySelector('#previous-frame').disabled = project.frame === 0;
    document.querySelector('#next-frame').disabled = project.frame === frameCount() - 1;
    updatePanel();
}

function leaveSketch() {
    afterDrafts(() => {
        storeFrame();
        screen = false;
        syncWorkspace();
        updatePanel();
        render();
    });
}

function renderKeyboard() {
    const rows = keyboardMode === 'numbers'
        ? ['1234567890', '@#$%&*()-+', '!?/":;,.=_\'']
        : ['qwertyuiop', 'asdfghjkl', 'zxcvbnm!?'];
    keyboard.replaceChildren();
    function key(row, label, action, attribute) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = label;
        if (attribute) button.setAttribute(attribute, '');
        button.addEventListener('pointerdown', event => event.preventDefault());
        button.addEventListener('click', action);
        row.append(button);
    }
    for (const letters of rows) {
        const row = document.createElement('div');
        row.className = 'key-row';
        for (const glyph of upperCase ? letters.toUpperCase() : letters) {
            key(row, glyph, () => {
                typeKey(glyph);
                if (upperCase) {
                    upperCase = false;
                    renderKeyboard();
                }
            });
        }
        keyboard.append(row);
    }
    const row = document.createElement('div');
    row.className = 'key-row';
    key(row, keyboardMode === 'numbers' ? 'ABC' : '123', () => {
        keyboardMode = keyboardMode === 'numbers' ? 'letters' : 'numbers';
        renderKeyboard();
    }, 'data-wide');
    key(row, 'Shift', () => {
        upperCase = !upperCase;
        renderKeyboard();
    }, 'data-wide');
    key(row, 'Space', () => typeKey(' '), 'data-space');
    if (entry.multiline) key(row, 'Return', () => typeKey('\n'));
    key(row, 'Delete', () => typeKey(null), 'data-wide');
    keyboard.append(row);
}

function typeKey(glyph) {
    let start = entryValue.selectionStart;
    const end = entryValue.selectionEnd;
    if (glyph === null && start === end && start > 0) {
        const preceding = [...entryValue.value.slice(0, start)].at(-1);
        start -= preceding.length;
    }
    if (glyph !== null && entryValue.value.length - (end - start) + glyph.length > entry.limit) return;
    entryValue.setRangeText(glyph ?? '', start, end, 'end');
    entryValue.focus({ preventScroll: true });
}

function openEntry(options) {
    entry = { ...options, returnTo: deviceScreen };
    keyboardMode = 'letters';
    upperCase = false;
    document.querySelector('#entry-title').textContent = entry.title;
    document.querySelector('#entry-apply').textContent = entry.actionLabel;
    entryValue.maxLength = entry.limit;
    entryValue.value = entry.value;
    renderKeyboard();
    showDeviceScreen('entry');
    entryValue.focus({ preventScroll: true });
    entryValue.setSelectionRange(entryValue.value.length, entryValue.value.length);
}

function closeEntry() {
    showDeviceScreen(entry.returnTo);
}

const colorChannels = ['red', 'green', 'blue'].map(name => document.querySelector('#color-' + name));
function currentColor() {
    return '#' + colorChannels.map(channel => Number(channel.value).toString(16).padStart(2, '0')).join('');
}

function previewColor() {
    document.querySelector('#device-color-preview').style.background = currentColor();
}

function openTextColor() {
    const color = textColor ?? paletteHex();
    colorChannels.forEach((channel, i) => { channel.value = Number.parseInt(color.slice(1 + i * 2, 3 + i * 2), 16); });
    previewColor();
    showDeviceScreen('color');
}

function pageDimensions(page) {
    const { rows, columns } = layouts[page.layout];
    const border = 24, gap = 16;
    return { rows, columns, border, gap,
        width: columns * W + (columns - 1) * gap + 2 * border,
        height: rows * H + (rows - 1) * gap + 2 * border };
}

function frameOrigin(index, dimensions) {
    return [
        dimensions.border + (index % dimensions.columns) * (W + dimensions.gap),
        dimensions.border + Math.floor(index / dimensions.columns) * (H + dimensions.gap)
    ];
}

function frameRect(page, index, dimensions = pageDimensions(page)) {
    if (page.positions?.[index]) return page.positions[index];
    const [x, y] = frameOrigin(index, dimensions);
    return { x, y, width: W, height: H };
}

const frameLayers = new WeakMap();
function frameLayer(frame) {
    const cached = frameLayers.get(frame);
    if (cached?.ink === frame.ink && cached?.tone === frame.tone) return cached.layer;
    const layer = cached?.layer ?? document.createElement('canvas');
    layer.width = W;
    layer.height = H;
    const context = layer.getContext('2d');
    const pixels = context.createImageData(W, H);
    for (let p = 0; p < N; p++) {
        const color = frame.ink && frame.ink[p] !== E ? frame.ink[p] : frame.tone?.[p] ?? E;
        if (color === E) continue;
        pixels.data[p * 4] = (color >> 11) * 255 / 31;
        pixels.data[p * 4 + 1] = ((color >> 5) & 63) * 255 / 63;
        pixels.data[p * 4 + 2] = (color & 31) * 255 / 31;
        pixels.data[p * 4 + 3] = 255;
    }
    context.putImageData(pixels, 0, 0);
    frameLayers.set(frame, { layer, ink: frame.ink, tone: frame.tone });
    return layer;
}

function drawComicPage(context, page, destination) {
    const dimensions = pageDimensions(page);
    const { width, height } = dimensions;
    const scale = Math.min(destination.width / width, destination.height / height);
    const x = destination.x + (destination.width - width * scale) / 2;
    const y = destination.y + (destination.height - height * scale) / 2;
    context.save();
    context.translate(x, y);
    context.scale(scale, scale);
    context.fillStyle = '#fff1d2';
    context.fillRect(0, 0, width, height);
    for (let i = 0; i < frameCount(page); i++) {
        const rect = frameRect(page, i, dimensions);
        const frame = page.frames[i];
        context.drawImage(blankPaper, rect.x, rect.y, rect.width, rect.height);
        if (hasFrame(frame)) {
            const fit = Math.min(rect.width / W, rect.height / H);
            const left = rect.x + (rect.width - W * fit) / 2;
            const top = rect.y + (rect.height - H * fit) / 2;
            context.drawImage(frameLayer(frame), left, top, W * fit, H * fit);
        }
        context.lineWidth = 4;
        context.strokeStyle = '#34271b';
        context.strokeRect(rect.x, rect.y, rect.width, rect.height);
    }
    context.restore();
    return { x, y, scale };
}

function openLayout() {
    afterDrafts(() => {
        storeFrame();
        layoutSelection = project.frame;
        updatePanel();
        render();
        showDeviceScreen('layout');
    });
}

function selectedFramePixels() {
    const rect = frameRect(currentPage(), layoutSelection);
    const { x, y, scale } = layoutPlot;
    return {
        x: x + rect.x * scale, y: y + rect.y * scale,
        width: rect.width * scale, height: rect.height * scale
    };
}

function renderLayoutEditor() {
    if (deviceScreen !== 'layout') return;
    const page = currentPage();
    layoutSelection = clamp(layoutSelection, 0, frameCount() - 1);
    layoutName.textContent = editLabel(page, project.page);
    layoutFrameName.textContent = 'Frame ' + (layoutSelection + 1) + ' / ' + frameCount();
    document.querySelector('#previous-page').disabled = project.page === 0;
    document.querySelector('#next-page').disabled = project.page === project.pages.length - 1;
    document.querySelector('#layout-previous-frame').disabled = layoutSelection === 0;
    document.querySelector('#layout-next-frame').disabled = layoutSelection === frameCount() - 1;
    document.querySelector('#reset-layout-frame').disabled = !page.positions?.[layoutSelection];
    layoutContext.fillStyle = '#bb9c71';
    layoutContext.fillRect(0, 0, layoutPaper.width, layoutPaper.height);
    layoutPlot = drawComicPage(layoutContext, page, {
        x: 26, y: 25, width: layoutPaper.width - 52, height: layoutPaper.height - 50
    });
    const selection = selectedFramePixels();
    layoutContext.lineWidth = 3;
    layoutContext.strokeStyle = '#a36724';
    layoutContext.strokeRect(selection.x, selection.y, selection.width, selection.height);
    layoutContext.fillStyle = '#ffcf45';
    const right = selection.x + selection.width;
    const bottom = selection.y + selection.height;
    layoutContext.fillRect(right - 16, bottom - 16, 32, 32);
    layoutContext.strokeStyle = '#39261a';
    layoutContext.strokeRect(right - 16, bottom - 16, 32, 32);
    layoutContext.beginPath();
    layoutContext.moveTo(right - 7, bottom + 7);
    layoutContext.lineTo(right + 7, bottom - 7);
    layoutContext.moveTo(right + 1, bottom + 7);
    layoutContext.lineTo(right + 7, bottom + 1);
    layoutContext.stroke();
}

function layoutPoint(event) {
    const bounds = layoutPaper.getBoundingClientRect();
    const scaleX = bounds.width / layoutPaper.offsetWidth, scaleY = bounds.height / layoutPaper.offsetHeight;
    return [
        ((event.clientX - bounds.left) / scaleX - layoutPaper.clientLeft) * layoutPaper.width / layoutPaper.clientWidth,
        ((event.clientY - bounds.top) / scaleY - layoutPaper.clientTop) * layoutPaper.height / layoutPaper.clientHeight
    ];
}

function adjustFrame(original, dx, dy, resize) {
    const page = currentPage();
    const dimensions = pageDimensions(page);
    const limitX = dimensions.width - dimensions.border;
    const limitY = dimensions.height - dimensions.border;
    const next = { ...original };
    if (resize) {
        next.width = clamp(original.width + dx, Math.min(150, limitX - original.x), limitX - original.x);
        next.height = clamp(original.height + dy, Math.min(110, limitY - original.y), limitY - original.y);
    } else {
        next.x = clamp(original.x + dx, dimensions.border, limitX - original.width);
        next.y = clamp(original.y + dy, dimensions.border, limitY - original.height);
    }
    if (Object.keys(next).every(key => next[key] === frameRect(page, layoutSelection, dimensions)[key])) return false;
    (page.positions ??= [])[layoutSelection] = next;
    renderLayoutEditor();
    return true;
}

layoutPaper.addEventListener('pointerdown', event => {
    if (event.button !== 0 || layoutDrag) return;
    const [x, y] = layoutPoint(event);
    const selected = selectedFramePixels();
    const resize = Math.abs(x - selected.x - selected.width) <= 32 &&
        Math.abs(y - selected.y - selected.height) <= 32;
    if (!resize) {
        const px = (x - layoutPlot.x) / layoutPlot.scale, py = (y - layoutPlot.y) / layoutPlot.scale;
        let found = -1;
        for (let i = frameCount() - 1; i >= 0; i--) {
            const rect = frameRect(currentPage(), i);
            if (px >= rect.x && px <= rect.x + rect.width && py >= rect.y && py <= rect.y + rect.height) {
                found = i;
                break;
            }
        }
        if (found < 0) return;
        layoutSelection = found;
        renderLayoutEditor();
    }
    layoutDrag = {
        id: event.pointerId, x, y, resize, changed: false,
        original: frameRect(currentPage(), layoutSelection),
        previous: currentPage().positions?.[layoutSelection]
    };
    layoutPaper.setPointerCapture(event.pointerId);
});

layoutPaper.addEventListener('pointermove', event => {
    if (event.pointerId !== layoutDrag?.id) return;
    const [x, y] = layoutPoint(event);
    const { scale } = layoutPlot;
    const changed = adjustFrame(layoutDrag.original, (x - layoutDrag.x) / scale,
        (y - layoutDrag.y) / scale, layoutDrag.resize);
    layoutDrag.changed ||= changed;
});

function finishLayoutDrag(event) {
    if (event.pointerId !== layoutDrag?.id) return;
    if (layoutDrag.changed) {
        if (event.type === 'pointerup') scheduleSave();
        else {
            currentPage().positions[layoutSelection] = layoutDrag.previous ?? null;
            renderLayoutEditor();
        }
    }
    layoutDrag = null;
}

for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    layoutPaper.addEventListener(name, finishLayoutDrag);
}

layoutPaper.addEventListener('keydown', event => {
    const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const delta = arrows[event.key];
    if (!delta) return;
    event.preventDefault();
    if (adjustFrame(frameRect(currentPage(), layoutSelection), delta[0] * 12, delta[1] * 12, event.shiftKey)) {
        scheduleSave();
    }
});

function storage() {
    if (!database) {
        database = new Promise((resolve, reject) => {
            const request = indexedDB.open('skicak-comic', 1);
            request.onupgradeneeded = () => request.result.createObjectStore('projects');
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }
    return database;
}

async function restoreProject() {
    const db = await storage();
    const stored = await new Promise((resolve, reject) => {
        const request = db.transaction('projects').objectStore('projects').get('current');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    if (stored?.version === 1 && stored.pages.length) project = stored;
    loadFrame();
}

function showStatus(message) {
    if (editStatus.textContent === message) return;
    editStatus.textContent = message;
    document.querySelector('#save-status').textContent = message;
}

function persistProject() {
    clearTimeout(saveTimer);
    storeFrame();
    const snapshot = structuredClone(project);
    const generation = saveGeneration;
    const write = writes.then(async () => {
        const db = await storage();
        await new Promise((resolve, reject) => {
            const tx = db.transaction('projects', 'readwrite');
            tx.oncomplete = resolve;
            tx.onabort = tx.onerror = () => reject(tx.error);
            tx.objectStore('projects').put(snapshot, 'current');
        });
    });
    writes = write.catch(() => {});
    return write.then(() => {
        if (generation === saveGeneration) showStatus('Saved on this device');
    }).catch(() => {
        showStatus('Local save failed. Download the project to keep it.');
    });
}

function scheduleSave() {
    saveGeneration++;
    clearTimeout(saveTimer);
    showStatus('Saving…');
    saveTimer = setTimeout(persistProject, 420);
}

function markFrameChanged() {
    currentPage().frames[project.frame].dirty = true;
    scheduleSave();
}

document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && editStatus.textContent === 'Saving…') persistProject();
});

function openPages() {
    refreshPagesScreen();
    showDeviceScreen('pages');
}

function refreshPagesScreen() {
    const page = currentPage();
    const pageList = document.querySelector('#page-list');
    pageList.replaceChildren(...project.pages.map((item, index) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = editLabel(item, index);
        button.title = button.textContent;
        button.setAttribute('aria-pressed', String(index === project.page));
        button.addEventListener('click', () => {
            openFrame(index, index === project.page ? project.frame : 0);
            layoutSelection = project.frame;
            refreshPagesScreen();
        });
        return button;
    }));
    pageList.children[project.page]?.scrollIntoView({ block: 'nearest' });
    document.querySelector('#move-page-earlier').disabled = project.page === 0;
    document.querySelector('#move-page-later').disabled = project.page === project.pages.length - 1;
    document.querySelector('#delete-page').disabled = project.pages.length === 1;
    layoutChoices.replaceChildren();
    for (const [key, layout] of Object.entries(layouts)) {
        const button = document.createElement('button');
        const preview = document.createElement('span');
        preview.className = 'layout-preview';
        preview.style.gridTemplateColumns = 'repeat(' + layout.columns + ', 1fr)';
        for (let i = 0; i < layout.rows * layout.columns; i++) preview.append(document.createElement('i'));
        button.type = 'button';
        button.setAttribute('aria-pressed', String(page.layout === key));
        button.append(preview, layout.label);
        button.addEventListener('click', () => {
            if (page.layout === key) return;
            const applyPreset = () => {
                storeFrame();
                page.layout = key;
                delete page.positions;
                project.frame = Math.min(project.frame, frameCount() - 1);
                layoutSelection = project.frame;
                loadFrame();
                syncWorkspace();
                refreshPagesScreen();
                scheduleSave();
                render();
            };
            if (page.positions?.some(Boolean)) {
                confirmOnDevice('Use layout preset', 'Replace the custom frame positions with this preset? Frame artwork is kept.',
                    'Use preset', applyPreset);
            } else {
                applyPreset();
            }
        });
        layoutChoices.append(button);
    }
    document.querySelector('#layout-note').textContent = page.frames.slice(frameCount()).some(hasFrame)
        ? 'Art in frames outside this layout is kept. Choose a larger layout to see it again.' : '';
}

function addPage(duplicate) {
    storeFrame();
    const page = duplicate ? structuredClone(currentPage()) : makePage();
    if (duplicate) page.title = (editLabel(page, project.page) + ' copy').slice(0, 60);
    project.pages.splice(project.page + 1, 0, page);
    openFrame(project.page + 1, 0);
    layoutSelection = 0;
    refreshPagesScreen();
    document.querySelector('#rename-page').focus();
}

function movePage(delta) {
    const index = project.page, target = index + delta;
    const [page] = project.pages.splice(index, 1);
    project.pages.splice(target, 0, page);
    project.page = target;
    syncWorkspace();
    refreshPagesScreen();
    scheduleSave();
}

function openSave() {
    storeFrame();
    document.querySelector('#draft-save-note').hidden = !(textDraft || bubbleDraft);
    showDeviceScreen('save');
}

function download(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function exportPage() {
    storeFrame();
    const page = currentPage();
    const output = document.createElement('canvas');
    const { width, height } = pageDimensions(page);
    output.width = width;
    output.height = height;
    drawComicPage(output.getContext('2d'), page, { x: 0, y: 0, width, height });
    const name = editLabel(page, project.page).trim().replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-|-$/g, '') || 'page';
    output.toBlob(blob => {
        if (blob) download(blob, 'skicak-' + name + '.png');
    });
}

function encodePixels(pixels) {
    if (!pixels) return null;
    const runs = [];
    for (let start = 0; start < pixels.length;) {
        const color = pixels[start];
        let end = start + 1;
        while (end < pixels.length && end - start < 65535 && pixels[end] === color) end++;
        runs.push(end - start, color);
        start = end;
    }
    const compressed = runs.length < pixels.length;
    const data = compressed ? Uint16Array.from(runs) : pixels;
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    }
    return { encoding: compressed ? 'runs' : 'pixels', data: btoa(binary) };
}

function decodePixels(layer) {
    if (layer === null || layer === undefined) return null;
    if (!layer || !['runs', 'pixels'].includes(layer.encoding) ||
        typeof layer.data !== 'string' || layer.data.length > Math.ceil(N * 2 / 3) * 4) {
        throw new Error('Invalid layer');
    }
    const binary = atob(layer.data);
    if (binary.length % 2 !== 0) throw new Error('Invalid layer size');
    const words = new Uint16Array(Uint8Array.from(binary, char => char.charCodeAt(0)).buffer);
    if (layer.encoding === 'pixels' && words.length === N) return words;
    if (layer.encoding !== 'runs' || words.length % 2 !== 0) throw new Error('Invalid pixel data');
    const pixels = new Uint16Array(N);
    let offset = 0;
    for (let i = 0; i < words.length; i += 2) {
        const end = offset + words[i];
        if (end > N || end === offset) throw new Error('Invalid pixel run');
        pixels.fill(words[i + 1], offset, end);
        offset = end;
    }
    if (offset !== N) throw new Error('Incomplete image');
    return pixels;
}

function exportProject() {
    storeFrame();
    const file = {
        format: 'SKICAK', version: 1, page: project.page, frame: project.frame,
        pages: project.pages.map(page => ({
            title: page.title, layout: page.layout, positions: page.positions,
            frames: Array.from(page.frames, frame => frame ? {
                ink: encodePixels(frame.ink), tone: encodePixels(frame.tone)
            } : null)
        }))
    };
    download(new Blob([JSON.stringify(file)], { type: 'application/json' }), 'comic.skicak.json');
}

function importPositions(page) {
    if (page.positions === undefined) return undefined;
    if (!Array.isArray(page.positions) || page.positions.length > frameCount(page)) throw new Error('Invalid frame layout');
    const limits = pageDimensions(page);
    return page.positions.map(rect => {
        if (rect === null) return null;
        if (!rect || ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) ||
            rect.x < 0 || rect.y < 0 || rect.width <= 0 || rect.height <= 0 ||
            rect.x + rect.width > limits.width + .01 || rect.y + rect.height > limits.height + .01) {
            throw new Error('Invalid frame dimensions');
        }
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    });
}

async function importProject(file) {
    if (!file) return;
    let imported;
    try {
        const data = JSON.parse(await file.text());
        if (data.format !== 'SKICAK' || data.version !== 1 || !Array.isArray(data.pages) || !data.pages.length) {
            throw new Error('Invalid project');
        }
        const pages = data.pages.map(page => {
            if (!Object.hasOwn(layouts, page.layout) || !Array.isArray(page.frames) || page.frames.length > 6) {
                throw new Error('Invalid page');
            }
            return {
                title: typeof page.title === 'string' ? page.title.slice(0, 60) : '',
                layout: page.layout,
                positions: importPositions(page),
                frames: page.frames.map(frame => frame ? {
                    ink: decodePixels(frame.ink), tone: decodePixels(frame.tone)
                } : null)
            };
        });
        const page = clamp(Number.isInteger(data.page) ? data.page : 0, 0, pages.length - 1);
        const frame = clamp(Number.isInteger(data.frame) ? data.frame : 0, 0, frameCount(pages[page]) - 1);
        imported = { version: 1, pages, page, frame };
    } catch {
        showStatus('This file could not be opened as a SKICAK project.');
        return;
    }
    storeFrame();
    const loadImported = async () => {
        textDraft = bubbleDraft = null;
        captionText = '';
        project = imported;
        histories.clear();
            loadFrame();
        syncWorkspace();
        render();
        await persistProject();
        showDeviceScreen(null);
    };
    if (textDraft || bubbleDraft || project.pages.some(page => page.frames.some(hasFrame) || page.positions?.some(Boolean))) {
        confirmOnDevice('Open project', 'Replace the open comic? Download the current project first if you want to keep it.',
            'Replace comic', loadImported);
    } else {
        loadImported();
    }
}

function backDevice() {
    if (deviceScreen === 'entry') closeEntry();
    else if (deviceScreen === 'confirm') showDeviceScreen(confirmReturn);
    else if (deviceScreen === 'pages') showDeviceScreen('layout');
    else showDeviceScreen(null);
}

window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && deviceScreen) {
        e.preventDefault();
        e.stopImmediatePropagation();
        backDevice();
        return;
    }
    if (!screen || !(e.ctrlKey || e.metaKey) || e.altKey ||
        deviceScreen || e.target.closest?.('input,textarea,select,[contenteditable=true]')) return;
    const key = e.key.toLowerCase();
    if (key === 's') {
        e.preventDefault();
        openSave();
    } else if (!textDraft && !bubbleDraft && (key === 'z' || key === 'y')) {
        e.preventDefault();
        undo(key === 'y' || e.shiftKey);
    }
});

window.addEventListener('resize', positionDevice);
function switchLayoutPage(delta) {
    openFrame(project.page + delta, 0);
    layoutSelection = 0;
    renderLayoutEditor();
}

document.querySelector('#previous-page').addEventListener('click', () => switchLayoutPage(-1));
document.querySelector('#next-page').addEventListener('click', () => switchLayoutPage(1));
document.querySelector('#previous-frame').addEventListener('click', () => requestFrame(project.page, project.frame - 1));
document.querySelector('#next-frame').addEventListener('click', () => requestFrame(project.page, project.frame + 1));
document.querySelector('#open-layout').addEventListener('click', openLayout);
document.querySelector('#manage-pages').addEventListener('click', openPages);
document.querySelector('#edit-layout-frame').addEventListener('click', () => {
    openFrame(project.page, layoutSelection);
    showDeviceScreen(null);
});
document.querySelector('#layout-previous-frame').addEventListener('click', () => {
    layoutSelection--;
    renderLayoutEditor();
});
document.querySelector('#layout-next-frame').addEventListener('click', () => {
    layoutSelection++;
    renderLayoutEditor();
});
document.querySelector('#reset-layout-frame').addEventListener('click', () => {
    currentPage().positions[layoutSelection] = null;
    renderLayoutEditor();
    scheduleSave();
});
for (const button of devicePanel.querySelectorAll('[data-back]')) button.addEventListener('click', backDevice);
document.querySelector('#entry-cancel').addEventListener('click', closeEntry);
document.querySelector('#entry-apply').addEventListener('click', () => {
    const value = (entry.multiline ? entryValue.value : entryValue.value.replace(/\s*\n\s*/g, ' ')).trim();
    if (entry.multiline && !value) {
        entryValue.focus({ preventScroll: true });
        return;
    }
    closeEntry();
    entry.onApply(value);
});
entryValue.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !entry.multiline) {
        e.preventDefault();
        document.querySelector('#entry-apply').click();
    }
});
document.querySelector('#confirm-cancel').addEventListener('click', backDevice);
document.querySelector('#confirm-apply').addEventListener('click', () => {
    const action = confirmAction;
    showDeviceScreen(confirmReturn);
    action();
});
for (const channel of colorChannels) channel.addEventListener('input', previewColor);
document.querySelector('#choose-text-color').addEventListener('click', () => {
    textColor = currentColor();
    document.querySelector('#text-color-button').style.background = textColor;
    showDeviceScreen(null);
    if (textDraft) paintText();
});
document.querySelector('#rename-page').addEventListener('click', () => {
    openEntry({
        title: 'Page title', value: currentPage().title, limit: 60, multiline: false,
        actionLabel: 'Apply title',
        onApply(value) {
            currentPage().title = value;
            syncWorkspace();
            refreshPagesScreen();
            scheduleSave();
        }
    });
});
document.querySelector('#add-page').addEventListener('click', () => addPage(false));
document.querySelector('#duplicate-page').addEventListener('click', () => addPage(true));
document.querySelector('#move-page-earlier').addEventListener('click', () => movePage(-1));
document.querySelector('#move-page-later').addEventListener('click', () => movePage(1));
document.querySelector('#delete-page').addEventListener('click', () => {
    if (project.pages.length <= 1) return;
    confirmOnDevice('Delete page', 'Delete this page and its frames?', 'Delete page', () => {
        storeFrame();
        const [removed] = project.pages.splice(project.page, 1);
        removed.frames.forEach(frame => histories.delete(frame));
        project.page = Math.min(project.page, project.pages.length - 1);
        project.frame = 0;
        layoutSelection = 0;
        loadFrame();
        syncWorkspace();
        refreshPagesScreen();
        scheduleSave();
        render();
    });
});
document.querySelector('#save-local').addEventListener('click', persistProject);
document.querySelector('#export-page').addEventListener('click', exportPage);
document.querySelector('#export-project').addEventListener('click', exportProject);
document.querySelector('#import-project').addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => {
    const [file] = fileInput.files;
    fileInput.value = '';
    importProject(file);
});
