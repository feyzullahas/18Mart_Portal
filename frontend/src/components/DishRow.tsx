import { useState } from 'react';
import { FiChevronDown } from 'react-icons/fi';
import type { MealItem } from '../services/mealService';
import { dishPhotos } from '../services/dishPhotoLookup';
import '../styles/DishRow.css';

function DishPhoto({ photo }: { photo: ReturnType<typeof dishPhotos>[number] }) {
    const [failed, setFailed] = useState(false);
    if (failed) return <p role="status">{photo.label} fotoğrafı yüklenemedi.</p>;
    return (
        <figure>
            <img src={photo.src} alt={photo.label} referrerPolicy="no-referrer" onError={() => setFailed(true)} />
            <figcaption>
                <strong>{photo.label}</strong> · {photo.credit
                    ? <>Temsili görsel · <a href={photo.credit.href} target="_blank" rel="noreferrer">{photo.credit.text}</a></>
                    : 'Yapay zekâ ile üretilmiş temsili görsel'}
            </figcaption>
        </figure>
    );
}

export function DishRow({ meal }: { meal: MealItem }) {
    const [open, setOpen] = useState(false);
    const matches = dishPhotos(meal.name);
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
            {open && matches.map((photo, index) => <DishPhoto key={index + photo.src} photo={photo} />)}
        </div>
    );
}
