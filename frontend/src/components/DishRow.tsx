import { useState } from 'react';
import { FiChevronDown } from 'react-icons/fi';
import type { MealItem } from '../services/mealService';
import photos from '../services/dishPhotos.json';
import '../styles/DishRow.css';

function normalize(name: string) {
    return name.toLocaleLowerCase('tr').replaceAll('ı', 'i').normalize('NFD')
        .replace(/\p{M}/gu, '').replace(/[^a-z]+/g, ' ').trim()
        .replace(/\bcorbasi\b/g, 'corba').replace(/\bsalatasi\b/g, 'salata')
        .replace(/\bbiber dolmasi\b/g, 'biber dolma').replace(/\bpilavi\b/g, 'pilav')
        .replace(/\bgaleta unlu tavuk\b/g, 'snitzel').replace(/\bcigkofte\b/g, 'cig kofte');
}

const catalog = photos.map(photo => ({ ...photo, term: normalize(photo.name) }))
    .sort((a, b) => b.term.length - a.term.length);

function findPhoto(name: string) {
    const dish = ' ' + normalize(name.split(/[+(]/)[0]) + ' ';
    return catalog.find(photo => dish.includes(' ' + photo.term + ' '));
}

function DishPhoto({ photo }: { photo: typeof catalog[number] }) {
    const [failed, setFailed] = useState(false);
    const path = photo.path.split('/').map(encodeURIComponent).join('/');
    const file = path.split('/')[2];
    const src = 'https://upload.wikimedia.org/wikipedia/commons/' +
        (photo.thumbnail ? 'thumb/' + path + '/500px-' + file : path);
    if (failed) return <p role="status">{photo.name} fotoğrafı yüklenemedi.</p>;
    return (
        <figure>
            <img src={src}
                alt={photo.name} referrerPolicy="no-referrer" onError={() => setFailed(true)} />
            <figcaption>
                {photo.name} · Temsili görsel · <a href={'https://commons.wikimedia.org/wiki/File:' + file}
                    target="_blank" rel="noreferrer">{photo.author} ({photo.license})</a>
            </figcaption>
        </figure>
    );
}

export function DishRow({ meal }: { meal: MealItem }) {
    const [open, setOpen] = useState(false);
    const matches = [...new Set(meal.name.split(/\/|\s+[-–]\s+|\s+veya\s+/i).map(findPhoto))]
        .filter(photo => photo !== undefined);
    const content = <>
        <span className="meal-name">{meal.name}</span>
        {meal.calories != null && meal.calories > 0 && <span className="cal">{meal.calories} kcal</span>}
    </>;
    if (!matches.length) return <div className="meal-row">{content}</div>;
    return (
        <div className="dish-preview">
            <button type="button" className="meal-row" aria-expanded={open}
                aria-label={meal.name + (meal.calories ? ' ' + meal.calories + ' kcal' : '') + ' fotoğrafı'}
                onClick={() => setOpen(!open)}>
                {content}
                <FiChevronDown aria-hidden="true" />
            </button>
            {open && matches.map(photo => <DishPhoto key={photo.path} photo={photo} />)}
        </div>
    );
}
