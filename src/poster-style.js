const palettes = [
    {ink: '#f8ebdb', accent: '#e6ad7a', light: '#653c30', dark: '#1e1922'},
    {ink: '#e8f4ec', accent: '#90c6af', light: '#366359', dark: '#102322'},
    {ink: '#e9efff', accent: '#a6bce8', light: '#415982', dark: '#172238'},
    {ink: '#fcece9', accent: '#e1a7b2', light: '#643e5b', dark: '#221827'},
];

export function plainText(value) {
    return String(value || '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim();
}

export function posterStyle(name) {
    const text = plainText(name);
    const parts = text.match(/^(.+?)\s*(第\s*[0-9０-９零〇一二三四五六七八九十百两]+\s*季)$/u);
    const title = parts?.[1] || text;
    let hash = 0;
    for (const letter of title.normalize('NFKC').toLowerCase().replace(/\s/g, '')) {
        hash = (Math.imul(hash, 31) + letter.codePointAt(0)) | 0;
    }
    const palette = (hash >>> 0) % palettes.length;
    return {title, season: parts?.[2] || '', palette, colors: palettes[palette], short: title.length <= 9};
}
