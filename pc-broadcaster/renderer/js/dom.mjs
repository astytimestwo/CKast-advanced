// Tiny DOM helpers. Text always goes in as text; nothing is parsed as HTML.

import { ICONS } from './icons.mjs';

const SVG = 'http://www.w3.org/2000/svg';

export function h(tag, props = {}, ...children) {
    const element = document.createElement(tag);
    for (const [key, value] of Object.entries(props || {})) {
        if (value === undefined || value === null || value === false) continue;
        if (key === 'class') element.className = value;
        else if (key === 'text') element.textContent = value;
        else if (key === 'dataset') Object.assign(element.dataset, value);
        else if (key === 'on') for (const [event, handler] of Object.entries(value)) element.addEventListener(event, handler);
        else if (key === 'hidden') element.hidden = !!value;
        else if (key === 'disabled') element.disabled = !!value;
        else if (key === 'value') element.value = value;
        else element.setAttribute(key, value === true ? '' : String(value));
    }
    append(element, children);
    return element;
}

export function append(parent, children) {
    for (const child of children.flat(Infinity)) {
        if (child === null || child === undefined || child === false) continue;
        parent.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return parent;
}

export function icon(name, className = 'icon') {
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', className);
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    for (const [tag, attributes] of ICONS[name] || []) {
        const node = document.createElementNS(SVG, tag);
        for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
        svg.append(node);
    }
    return svg;
}

// Replace every <span data-icon="name"> in root with its icon.
export function hydrateIcons(root) {
    for (const slot of root.querySelectorAll('[data-icon]')) {
        slot.replaceWith(icon(slot.dataset.icon, slot.dataset.iconClass || 'icon'));
    }
}

export function setText(element, text) {
    const value = text === null || text === undefined ? '' : String(text);
    if (element.textContent !== value) element.textContent = value;
}

export function setAttr(element, name, value) {
    if (value === null || value === undefined || value === false) {
        if (element.hasAttribute(name)) element.removeAttribute(name);
        return;
    }
    const text = value === true ? '' : String(value);
    if (element.getAttribute(name) !== text) element.setAttribute(name, text);
}

export function setData(element, name, value) {
    const text = value === null || value === undefined ? undefined : String(value);
    if (text === undefined) delete element.dataset[name];
    else if (element.dataset[name] !== text) element.dataset[name] = text;
}

export function show(element, visible) {
    if (element.hidden === !visible) return;
    element.hidden = !visible;
}

export function clear(element) {
    while (element.firstChild) element.firstChild.remove();
}

// Keep a container's children in step with a list, by key: existing nodes
// are updated in place (focus and running animations survive). onRemove
// lets a caller stop what a node was running before it goes.
export function syncList(container, items, keyOf, create, update, onRemove = null) {
    const existing = new Map();
    for (const child of container.children) existing.set(child.dataset.key, child);
    let index = 0;
    for (const item of items) {
        const key = String(keyOf(item));
        let node = existing.get(key);
        if (node) existing.delete(key);
        else {
            node = create(item);
            node.dataset.key = key;
        }
        update(node, item);
        const at = container.children[index];
        if (at !== node) container.insertBefore(node, at || null);
        index += 1;
    }
    for (const node of existing.values()) {
        if (onRemove) onRemove(node);
        node.remove();
    }
}

export function cssUrl(url) {
    return 'url("' + String(url).replace(/[\r\n]/g, '').replace(/["\\]/g, (char) => '\\' + char) + '")';
}
