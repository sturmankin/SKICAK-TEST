(() => {
    const src = document.currentScript.src;
    const asset = file => new URL(file, src);
    const panel = document.querySelector('#prague-map');
    const plot = panel.querySelector('#prague-plot');
    const ctx = plot.getContext('2d');
    const aerialCanvas = document.createElement('canvas');
    const aerialContext = aerialCanvas.getContext('2d');
    const message = panel.querySelector('#prague-status');
    const placeList = panel.querySelector('#prague-places');
    const placesButton = panel.querySelector('#prague-find');
    const layerButton = panel.querySelector('#prague-layer');
    const width = plot.width, height = plot.height;
    const minScale = .025, maxScale = 4.2, initialScale = .072;
    const paper = '#f6e5ce', cream = '#fff0cd', ink = '#30251c', red = '#a64b34';
    const roads = [
        ['#93b7c8', 0, 2], ['#929887', .05, 1], ['#b2a593', .25, 1],
        ['#b49a7b', .105, 1], ['#a7744c', .045, 1], ['#ad6440', 0, 2], ['#a64b34', 0, 3]
    ];

    const offlineStatus = panel.querySelector('#prague-offline-state');
    const workerUrl = asset('prague-offline.js').href;
    async function prepareOffline() {
        if (!('serviceWorker' in navigator) || !('caches' in window)) return;
        const markReady = async () => {
            if (navigator.serviceWorker.controller?.scriptURL !== workerUrl ||
                !(await caches.match(asset('PRAGUE.PGA')))) return false;
            offlineStatus.textContent = 'Offline ready';
            return true;
        };
        try {
            if (await markReady()) return;
            offlineStatus.textContent = 'Saving offline copy…';
            await navigator.serviceWorker.register(workerUrl);
            if (await markReady()) return;
            const onController = () => markReady().then(ready => {
                if (ready) navigator.serviceWorker.removeEventListener('controllerchange', onController);
            });
            navigator.serviceWorker.addEventListener('controllerchange', onController);
            onController();
        } catch {
            offlineStatus.textContent = 'Map loaded';
        }
    }

    let data, detail, aerial, showAerial = true, pending, selected = -1, x, y, scale = initialScale, redraw;
    let drag, pinch;
    const pointers = new Map();
    const clamp = (v, min, max) => Math.min(Math.max(v, min), max);

    function bound() {
        const halfWidth = width / (2 * scale), halfHeight = height / (2 * scale);
        x = halfWidth * 2 >= data.size[0] ? data.size[0] / 2 : clamp(x, halfWidth, data.size[0] - halfWidth);
        y = halfHeight * 2 >= data.size[1] ? data.size[1] / 2 : clamp(y, halfHeight, data.size[1] - halfHeight);
    }

    function center() {
        [x, y] = data.center;
        selected = -1;
        scale = initialScale;
        bound();
    }

    function projectPoint(event) {
        const rect = plot.getBoundingClientRect();
        return [(event.clientX - rect.left) * width / rect.width, (event.clientY - rect.top) * height / rect.height];
    }

    function zoomAt(next, from, to = from) {
        const anchorX = x + (from[0] - width / 2) / scale;
        const anchorY = y + (from[1] - height / 2) / scale;
        scale = clamp(next, minScale, maxScale);
        x = anchorX - (to[0] - width / 2) / scale;
        y = anchorY - (to[1] - height / 2) / scale;
        bound();
        schedule();
    }

    function pan(dx, dy) {
        x += dx / scale;
        y += dy / scale;
        bound();
        schedule();
    }

    function schedule() {
        if (!redraw) redraw = requestAnimationFrame(() => {
            redraw = null;
            if (!panel.hidden && placeList.hidden) draw();
        });
    }

    function openDetail(buffer) {
        const bytes = new Uint8Array(buffer);
        const view = new DataView(buffer);
        const u16 = at => view.getUint16(at,true);
        const u32 = at => view.getUint32(at,true);
        if (bytes.length < 20 || u32(0) !== 0x31444750) throw new Error('Unsupported map detail');
        const cell = u16(4), columns = u16(6), rows = u16(8), count = u32(12);
        const payload = 20 + count * 6;
        if (!cell || !columns || !rows || !count || count > rows * columns || payload + u32(16) !== bytes.length) {
            throw new Error('Invalid map detail');
        }
        let previousKey = -1, previousOffset = -1;
        for (let i=0; i<count; ++i) {
            const key = u16(20+i*6), offset = u32(22+i*6);
            if (key <= previousKey || key >= rows*columns || offset <= previousOffset ||
                offset >= bytes.length-payload || (!i && offset !== 0)) throw new Error('Invalid detail tile');
            previousKey=key; previousOffset=offset;
        }
        return { bytes, cell, columns, rows, count, payload, u16, u32 };
    }

    function detailTiles(left,top,right,bottom,callback) {
        const {bytes,cell,columns,rows,count,payload,u16,u32} = detail;
        const x0 = Math.max(0,Math.floor(left/cell)), y0 = Math.max(0,Math.floor(top/cell));
        const x1 = Math.min(columns-1,Math.floor(right/cell)), y1 = Math.min(rows-1,Math.floor(bottom/cell));
        for (let y=y0; y<=y1; ++y) for (let x=x0; x<=x1; ++x) {
            const key = y*columns+x;
            let lo=0, hi=count;
            while(lo<hi) {
                const mid=(lo+hi)>>1;
                if(u16(20+mid*6)<key) lo=mid+1;
                else hi=mid;
            }
            if (lo === count || u16(20+lo*6) !== key) continue;
            const end = lo+1 < count ? payload+u32(22+(lo+1)*6) : bytes.length;
            for (let at=payload+u32(22+lo*6); at+2<=end;) {
                const type=bytes[at++];
                if (type <= 1) {
                    const n=bytes[at++];
                    if (n<(type===0?3:2) || at+n*2>end) break;
                    callback(type,x*cell,y*cell,bytes.subarray(at,at+n*2));
                    at+=n*2;
                } else {
                    if (type>4 || at+3>end) break;
                    const px=bytes[at++],py=bytes[at++],n=bytes[at++];
                    if (!n || n>40 || at+n>end) break;
                    callback(type,x*cell+px,y*cell+py,bytes.subarray(at,at+n));
                    at+=n;
                }
            }
        }
    }

    function openAerial(buffer) {
        const view = new DataView(buffer);
        if (view.byteLength < 16 || view.getUint32(0) !== 0x50524131) throw new Error('Invalid aerial atlas');
        const side = view.getUint16(4,true), levels = view.getUint16(6,true);
        const entries = view.getUint32(8,true), bytes = view.getUint32(12,true);
        const index = 16+levels*20, payload = index+entries*8;
        if (side < 32 || side > 512 || !levels || levels > 8 || entries > 8192 ||
            payload+bytes !== buffer.byteLength) throw new Error('Invalid aerial atlas');
        const layers = [];
        for (let offset=16; offset<index; offset+=20) {
            const values = Array.from({length:8},(_,i) => view.getUint16(offset+i*2,true));
            const [x,y,w,h,width,height,columns,rows] = values;
            const first = view.getUint32(offset+16,true);
            if (!w || !h || !width || !height || columns !== Math.ceil(width/side) ||
                rows !== Math.ceil(height/side) || first+columns*rows > entries) throw new Error('Invalid aerial layer');
            layers.push({x,y,w,h,width,height,columns,rows,first});
        }
        for (let offset=index; offset<payload; offset+=8) {
            const tile = view.getUint32(offset,true), size = view.getUint32(offset+4,true);
            if (!size || tile+size > bytes) throw new Error('Invalid aerial tile');
        }
        return {layers,side,view,index,payload,tiles:new Map()};
    }

    function drawAerial(left,top,right,bottom,tx,ty) {
        const {layers,side,view,index,payload,tiles} = aerial;
        const visible = new Set();
        for (const [i,l] of layers.entries()) {
            if (i && scale < (l.w === data.size[0] ? .085 : l.w < 4000 ? .55 : .16)) continue;
            const mx = l.w/l.width, my = l.h/l.height;
            const c0 = Math.max(0,Math.floor((left-l.x)/(side*mx)));
            const r0 = Math.max(0,Math.floor((top-l.y)/(side*my)));
            const c1 = Math.min(l.columns-1,Math.floor((right-l.x)/(side*mx)));
            const r1 = Math.min(l.rows-1,Math.floor((bottom-l.y)/(side*my)));
            if (r1 < r0 || c1 < c0) continue;
            const px = c0*side, py = r0*side;
            const sw = Math.min(l.width,(c1+1)*side)-px;
            const sh = Math.min(l.height,(r1+1)*side)-py;
            if (aerialCanvas.width < sw) aerialCanvas.width = sw;
            if (aerialCanvas.height < sh) aerialCanvas.height = sh;
            aerialContext.clearRect(0,0,sw,sh);
            let painted = false;
            for (let row=r0; row<=r1; ++row) for (let col=c0; col<=c1; ++col) {
                const id = l.first+row*l.columns+col;
                visible.add(id);
                const image = tiles.get(id);
                if (image) {
                    aerialContext.drawImage(image,col*side-px,row*side-py);
                    painted = true;
                } else if (!tiles.has(id)) {
                    const entry = index+id*8;
                    const start = payload+view.getUint32(entry,true), size = view.getUint32(entry+4,true);
                    tiles.set(id,null);
                    createImageBitmap(new Blob([new Uint8Array(view.buffer,start,size)],{type:'image/jpeg'}))
                        .then(bitmap => { tiles.set(id,bitmap); schedule(); }, () => {});
                }
            }
            // Join the JPEGs before scaling so interpolation crosses tile boundaries.
            if (painted) ctx.drawImage(aerialCanvas,0,0,sw,sh,tx(l.x+px*mx),ty(l.y+py*my),
                sw*mx*scale,sh*my*scale);
        }
        for (const [id,image] of tiles) {
            if (tiles.size <= 150) break;
            if (image && !visible.has(id)) { image.close(); tiles.delete(id); }
        }
    }

    function draw() {
        const left = x - width / (2 * scale), top = y - height / (2 * scale);
        const right = left + width / scale, bottom = top + height / scale;
        const tx = value => (value - left) * scale, ty = value => (value - top) * scale;
        ctx.fillStyle = paper;
        ctx.fillRect(0, 0, width, height);

        if (showAerial && aerial) drawAerial(left,top,right,bottom,tx,ty);
        else {
            for (const [ax,ay,bx,by,cx,cy,water] of data.areas) {
                if (Math.max(ax,bx,cx) < left || Math.min(ax,bx,cx) > right ||
                    Math.max(ay,by,cy) < top || Math.min(ay,by,cy) > bottom) continue;
                ctx.fillStyle = water ? '#93b7c8' : '#cbd3a0';
                ctx.beginPath();
                ctx.moveTo(tx(ax),ty(ay));
                ctx.lineTo(tx(bx),ty(by));
                ctx.lineTo(tx(cx),ty(cy));
                ctx.fill();
            }

            if (detail && scale >= .25) {
                detailTiles(left,top,right,bottom,(type,ox,oy,coordinates) => {
                    if (type>1) return;
                    ctx.beginPath();
                    ctx.moveTo(tx(ox+coordinates[0]),ty(oy+coordinates[1]));
                    for (let i=2;i<coordinates.length;i+=2) ctx.lineTo(tx(ox+coordinates[i]),ty(oy+coordinates[i+1]));
                    if (type === 0) {
                        ctx.closePath();
                        ctx.fillStyle = '#d9ac98';
                        ctx.fill();
                        if (scale >= .8) {
                            ctx.strokeStyle='#bd846f';
                            ctx.lineWidth=.85;
                            ctx.stroke();
                        }
                    } else {
                        ctx.strokeStyle='#a89277';
                        ctx.lineWidth=scale > 1 ? 1.45 : 1;
                        ctx.stroke();
                    }
                });
            }

            let previous = -1;
            for (const [l,t,r,b,first,count,style] of data.paths) {
                if (scale < roads[style][1] || r < left || l > right || b < top || t > bottom) continue;
                if (style !== previous) {
                    if (previous !== -1) ctx.stroke();
                    ctx.strokeStyle = roads[style][0];
                    ctx.lineWidth = roads[style][2] + (scale > 1 ? 2 : 0);
                    ctx.beginPath();
                    previous = style;
                }
                ctx.moveTo(tx(data.points[first*2]),ty(data.points[first*2+1]));
                for (let i=first+1;i<first+count;i++) ctx.lineTo(tx(data.points[i*2]),ty(data.points[i*2+1]));
            }
            if (previous !== -1) ctx.stroke();
        }

        ctx.lineWidth = 1;
        ctx.strokeStyle = '#926e51';
        if (scale < .2) ctx.strokeRect(tx(0),ty(0),data.size[0]*scale,data.size[1]*scale);
        const occupied = [[7,height-43,224,40], [width-65,6,63,70]];
        function label([px,py,rank,name], point = false, focus = false, address = false) {
            if (occupied.length >= 70 || px < left || px > right || py < top || py > bottom) return;
            const ox = tx(px), oy = ty(py);
            ctx.font = (point || rank === 0 ? 'bold ' : '') + (address ? '12px' : '15px') + ' system-ui, sans-serif';
            const w = Math.ceil(ctx.measureText(name).width) + 10, h = 22;
            let lx = point ? ox + 10 : ox - w/2;
            if (point && lx+w > width-7) lx = ox-w-10;
            const ly = oy-h/2;
            if (lx < 7 || ly < 7 || lx+w > width-7 || ly+h > height-7 ||
                occupied.some(([a,b,c,d]) => lx < a+c && lx+w > a && ly < b+d && ly+h > b)) return;
            occupied.push([lx,ly,w,h]);
            if (point) {
                ctx.fillStyle = red;
                ctx.beginPath();
                ctx.arc(ox,oy,focus ? 7 : 4,0,Math.PI*2);
                ctx.fill();
            }
            ctx.fillStyle = focus ? '#ffd370' : point ? cream : paper;
            ctx.fillRect(lx,ly,w,h);
            if (point) ctx.strokeRect(lx,ly,w,h);
            ctx.fillStyle = point ? red : address ? '#865747' : ink;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(name,lx+w/2,ly+h/2);
        }
        if (selected >= 0) label(data.places[selected],true,true);
        if (scale >= .062) data.places.forEach((place,i) => { if (i !== selected) label(place,true); });
        for (const place of data.labels) {
            if (scale >= [0,.095,.155,.26][place[2]]) label(place);
        }

        if (detail && scale >= .45) {
            const addresses = [];
            detailTiles(left,top,right,bottom,(type,px,py,bytes) => {
                if (type<2 || (type===2 && scale<1.3) || occupied.length>=70) return;
                const text = String.fromCharCode(...bytes);
                if (type===2) addresses.push([px,py,1,text]);
                else label([px,py,1,text],type===3);
            });
            for (const address of addresses) label(address,false,false,true);
        }

        const meters = scale < .04 ? 5000 : scale < .10 ? 2000 : scale < .20 ? 1000 : scale < .40 ? 500 : scale < .8 ? 200 : scale < 1.5 ? 100 : scale < 3 ? 50 : 20;
        const distance = Math.round(meters * scale);
        ctx.fillStyle = cream;
        ctx.fillRect(9,height-40,distance+16,31);
        ctx.fillRect(width-61,10,49,59);
        ctx.strokeStyle = ink;
        ctx.beginPath();
        ctx.moveTo(17,height-19);
        ctx.lineTo(17,height-14);
        ctx.lineTo(17+distance,height-14);
        ctx.lineTo(17+distance,height-19);
        ctx.stroke();
        ctx.font = 'bold 14px system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.fillStyle = ink;
        ctx.fillText(meters >= 1000 ? meters/1000 + ' km' : meters + ' m',17,height-28);
        ctx.fillText('N',width-41,54);
        ctx.fillStyle = red;
        ctx.beginPath();
        ctx.moveTo(width-36,18);
        ctx.lineTo(width-45,40);
        ctx.lineTo(width-27,40);
        ctx.fill();
    }

    function geometry() {
        const [a,b] = pointers.values();
        return { center:[(a[0]+b[0])/2,(a[1]+b[1])/2], distance:Math.max(1,Math.hypot(a[0]-b[0],a[1]-b[1])) };
    }

    plot.addEventListener('pointerdown', event => {
        if (!data || event.button !== 0 || pointers.size >= 2) return;
        plot.setPointerCapture(event.pointerId);
        pointers.set(event.pointerId,projectPoint(event));
        if (pointers.size === 1) drag = pointers.get(event.pointerId);
        else { pinch = geometry(); drag = null; }
    });
    plot.addEventListener('pointermove', event => {
        if (!pointers.has(event.pointerId)) return;
        const point = projectPoint(event);
        pointers.set(event.pointerId,point);
        if (pinch && pointers.size === 2) {
            const next = geometry();
            zoomAt(scale * next.distance/pinch.distance,pinch.center,next.center);
            pinch = next;
        } else if (drag) {
            pan(drag[0]-point[0],drag[1]-point[1]);
            drag = point;
        }
    });
    for (const type of ['pointerup','pointercancel','lostpointercapture']) {
        plot.addEventListener(type,event => {
            if (!pointers.delete(event.pointerId)) return;
            drag = null;
            if (!pointers.size) pinch = null;
        });
    }
    plot.addEventListener('wheel',event => {
        if (!data) return;
        event.preventDefault();
        zoomAt(scale * Math.exp(-event.deltaY * (event.deltaMode ? .025 : .0025)),projectPoint(event));
    },{passive:false});
    plot.addEventListener('dblclick',event => {
        if (data) zoomAt(scale*1.65,projectPoint(event));
    });
    plot.addEventListener('keydown',event => {
        if (!data) return;
        const dx = event.key === 'ArrowLeft' ? -64 : event.key === 'ArrowRight' ? 64 : 0;
        const dy = event.key === 'ArrowUp' ? -64 : event.key === 'ArrowDown' ? 64 : 0;
        if (dx || dy) { event.preventDefault(); pan(dx,dy); }
    });

    function showPlaces(show) {
        placeList.hidden = !show;
        placesButton.textContent = show ? 'Back to map' : 'Find places';
        if (!show) schedule();
    }
    panel.querySelector('#prague-home').onclick = () => {
        panel.hidden = true;
        pointers.clear();
        drag = pinch = null;
        showPlaces(false);
        document.querySelector('#screen').focus();
    };
    panel.querySelector('#prague-center').onclick = () => {
        if (data) { center(); showPlaces(false); }
    };
    for (const [id,factor] of [['#prague-in',1.65],['#prague-out',1/1.65]]) {
        panel.querySelector(id).onclick = () => {
            if (data) { showPlaces(false); zoomAt(scale*factor,[width/2,height/2]); }
        };
    }
    placesButton.onclick = () => { if (data) showPlaces(placeList.hidden); };

    function updateLayer() {
        layerButton.textContent = showAerial ? 'Street map' : 'Comic aerial';
        panel.querySelector('#prague-aerial-key').hidden = !showAerial;
        panel.querySelector('#prague-street-key').hidden = showAerial;
    }
    layerButton.onclick = () => {
        if (!aerial) return;
        showAerial = !showAerial;
        updateLayer();
        showPlaces(false);
    };

    function resize() {
        if (panel.hidden) return;
        const rect = document.querySelector('#screen').getBoundingClientRect();
        panel.style.transform = 'translate(' + rect.left + 'px,' + rect.top + 'px) scale(' + rect.width/1280 + ')';
    }
    new ResizeObserver(resize).observe(document.querySelector('#screen'));

    window.openPragueExplorer = async () => {
        panel.hidden = false;
        resize();
        panel.querySelector('#prague-home').focus();
        if (data) { schedule(); return; }
        if (pending) return;
        message.textContent = 'Loading offline map…';
        pending = Promise.all([
            fetch(asset('prague-map.json')).then(response => {
                if (!response.ok) throw new Error('Map unavailable');
                return response.json();
            }),
            fetch(asset('PRAGUE.PMD')).then(response => {
                if (!response.ok) throw new Error('Street detail unavailable');
                return response.arrayBuffer();
            }).then(openDetail),
            fetch(asset('PRAGUE.PGA')).then(response => {
                if (!response.ok) throw new Error('Aerial map unavailable');
                return response.arrayBuffer();
            }).then(openAerial).catch(() => null)
        ]);
        try {
            [data, detail, aerial] = await pending;
            showAerial = Boolean(aerial);
            layerButton.disabled = !aerial;
            updateLayer();
            center();
            for (const [index,[px,py,,name]] of data.places.entries()) {
                const button = document.createElement('button');
                button.type = 'button';
                button.textContent = name;
                button.onclick = () => {
                    selected = index; x = px; y = py; scale = .22; bound();
                    showPlaces(false);
                    plot.focus();
                };
                placeList.append(button);
            }
            message.textContent = '';
            schedule();
            prepareOffline();
        } catch {
            message.textContent = 'Map could not load. Return home and reopen Explore to retry.';
        } finally {
            pending = null;
        }
    };
})();
