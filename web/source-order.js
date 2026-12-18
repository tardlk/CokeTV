import {onBeforeUnmount, shallowRef, watch} from 'vue';

// 仅重排当前页的实例。搜索隐藏的源、其他页和未使用的脚本不参与移动。
export function sourceOrder(instances, rows, from, to) {
    const ids = rows.filter(row => !row.orphan).map(row => row.id);
    const slots = new Set(ids);
    const [moved] = ids.splice(from, 1);
    ids.splice(to, 0, moved);
    let index = 0;
    return instances.map(item => slots.has(item.id) ? ids[index++] : item.id);
}

export function useSourceDrag(visible, move) {
    const drag = shallowRef(null);
    let active, frame;

    function cancel() {
        if (!active) return;
        const {button, pointerId} = active;
        active = null;
        drag.value = null;
        if (frame != null) cancelAnimationFrame(frame);
        frame = null;
        window.removeEventListener('keydown', escape);
        window.removeEventListener('blur', cancel);
        if (button.hasPointerCapture(pointerId)) button.releasePointerCapture(pointerId);
    }
    function escape(event) { if (event.key === 'Escape') cancel(); }
    watch(visible, cancel);
    onBeforeUnmount(cancel);

    function start(event, from) {
        if (active || event.button !== 0 || !event.isPrimary) return;
        const button = event.currentTarget;
        const rows = [...button.closest('tbody').querySelectorAll('tr[data-source-id]')];
        const bounds = rows.map(row => row.getBoundingClientRect());
        button.setPointerCapture(event.pointerId);
        active = {button, pointerId: event.pointerId, from, bounds,
            y: event.clientY, startY: event.clientY + window.scrollY};
        window.addEventListener('keydown', escape);
        window.addEventListener('blur', cancel);
    }
    function preview() {
        const {from, bounds, startY, y} = active;
        const row = bounds[from];
        const offset = Math.max(bounds[0].top - row.top,
            Math.min(bounds.at(-1).bottom - row.bottom, y + window.scrollY - startY));
        const middle = row.top + offset + row.height / 2;
        const to = bounds.findIndex(rect => middle < rect.bottom);
        drag.value = {from, to, offset, height: row.height};
    }
    function scroll() {
        const speed = active.y < 96 ? -12 : active.y > window.innerHeight - 40 ? 12 : 0;
        frame = null;
        if (!speed) return;
        const before = window.scrollY;
        window.scrollBy(0, speed);
        if (window.scrollY === before) return;
        preview();
        frame = requestAnimationFrame(scroll);
    }
    function update(event) {
        if (active?.pointerId !== event.pointerId) return;
        active.y = event.clientY;
        if (!drag.value && Math.abs(active.y + window.scrollY - active.startY) < 4) return;
        preview();
        if (frame == null) frame = requestAnimationFrame(scroll);
    }
    function finish(event) {
        if (active?.pointerId !== event.pointerId) return;
        update(event);
        const result = drag.value;
        cancel();
        if (result && result.from !== result.to) move(result.from, result.to);
    }
    function rowStyle(index) {
        if (!drag.value) return;
        const {from, to, offset, height} = drag.value;
        const shift = index === from ? offset : index > from && index <= to ? -height :
            index < from && index >= to ? height : 0;
        return {transform: `translateY(${shift}px)`};
    }
    return {drag, start, update, finish, cancel, rowStyle};
}
