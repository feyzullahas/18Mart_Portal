import photos from './dishPhotos.json';

export function normalize(name: string) {
    return name.toLocaleLowerCase('tr').replaceAll('ı', 'i').normalize('NFD')
        .replace(/\p{M}/gu, '').replace(/[^a-z]+/g, ' ').trim()
        .replace(/\bcorbasi\b/g, 'corba').replace(/\bsalatasi\b/g, 'salata')
        .replace(/\bbiber dolmasi\b/g, 'biber dolma').replace(/\bpilavi\b/g, 'pilav')
        .replace(/\bcigkofte\b/g, 'cig kofte').replace(/\balinazik\b/g, 'ali nazik')
        .replace(/\bkarnabahar kizartmasi\b/g, 'karnabahar kizartma')
        .replace(/\bmakarna kavurma\b/g, 'makarna').replace(/\beriste kavurma\b/g, 'eriste');
}

// Vite emits hashed URLs. Only the selected row mounts image elements.
const local = import.meta.glob<string>('../assets/dishes/*.webp', {
    eager: true, import: 'default', query: '?url&no-inline',
});
type Photo = { term: string; src: string; credit?: { href: string; text: string } };
const catalog: Photo[] = [
    ...Object.entries(local).map(([path, src]) => ({
        term: normalize(path.split('/').pop()!.replace('.webp', '')), src,
    })),
    ...photos.map(photo => {
        const path = photo.path.split('/').map(encodeURIComponent).join('/');
        const file = path.split('/')[2];
        return {
            term: normalize(photo.name),
            src: 'https://upload.wikimedia.org/wikipedia/commons/' +
                (photo.thumbnail ? 'thumb/' + path + '/500px-' + file : path),
            credit: { href: 'https://commons.wikimedia.org/wiki/File:' + file,
                text: photo.author + ' (' + photo.license + ')' },
        };
    }),
].sort((a, b) => b.term.length - a.term.length);

export function dishOptions(name: string) {
    return name.split(/\/|\s+[-–—]\s+|\s+veya\s+/i)
        .map(option => option.split(/[+(]/)[0].replace(/\s+\d+(-\d+)?\s*(g|gr|ml)\.?$/i, '').trim())
        .filter(Boolean);
}

export function dishPhotos(name: string) {
    return dishOptions(name).flatMap(label => {
        const dish = ' ' + normalize(label) + ' ';
        const photo = catalog.find(entry => dish.includes(' ' + entry.term + ' '));
        return photo ? [{ ...photo, label }] : [];
    });
}
