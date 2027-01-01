import { useEffect } from 'react';
import {
    DndContext,
    PointerSensor,
    TouchSensor,
    closestCenter,
    useSensor,
    useSensors,
    type DragEndEvent,
} from '@dnd-kit/core';
import {
    SortableContext,
    arrayMove,
    useSortable,
    verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { FiArrowDown, FiArrowUp, FiPlus, FiRotateCcw, FiTrash2, FiX } from 'react-icons/fi';
import {
    HOME_CARDS_REGISTRY,
    resetHomeLayout,
    type HomeCardId,
    type HomeLayoutConfig,
} from '../services/homeLayoutService';

interface HomeCustomizerModalProps {
    isOpen: boolean;
    layout: HomeLayoutConfig;
    onChange: (next: HomeLayoutConfig) => void;
    onClose: () => void;
}

const SortableHomeCardRow = ({
    id,
    index,
    total,
    onMoveUp,
    onMoveDown,
    onRemove,
}: {
    id: HomeCardId;
    index: number;
    total: number;
    onMoveUp: () => void;
    onMoveDown: () => void;
    onRemove: () => void;
}) => {
    const def = HOME_CARDS_REGISTRY[id];
    const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
    const style = {
        transform: CSS.Transform.toString(transform),
        transition,
    };

    return (
        <div
            ref={setNodeRef}
            style={style}
            className={`home-cust-row ${isDragging ? 'dragging' : ''}`}
        >
            <button
                type="button"
                className="home-cust-handle"
                aria-label={`${def.title} kartını sürükle`}
                {...attributes}
                {...listeners}
            >
                ⋮⋮
            </button>
            <div className="home-cust-meta">
                <strong>{def.title}</strong>
                <span>{def.description}</span>
            </div>
            <div className="home-cust-actions">
                <button
                    type="button"
                    className="home-cust-icon-btn"
                    onClick={onMoveUp}
                    disabled={index === 0}
                    aria-label={`${def.title} kartını yukarı taşı`}
                    title="Yukarı taşı"
                >
                    <FiArrowUp />
                </button>
                <button
                    type="button"
                    className="home-cust-icon-btn"
                    onClick={onMoveDown}
                    disabled={index === total - 1}
                    aria-label={`${def.title} kartını aşağı taşı`}
                    title="Aşağı taşı"
                >
                    <FiArrowDown />
                </button>
                <button
                    type="button"
                    className="home-cust-icon-btn danger"
                    onClick={onRemove}
                    aria-label={`${def.title} kartını ana ekrandan kaldır`}
                    title="Kaldır"
                >
                    <FiTrash2 />
                </button>
            </div>
        </div>
    );
};

export function HomeCustomizerModal({
    isOpen,
    layout,
    onChange,
    onClose,
}: HomeCustomizerModalProps) {
    const sensors = useSensors(
        useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
        useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } })
    );

    useEffect(() => {
        if (!isOpen) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [isOpen, onClose]);

    if (!isOpen) return null;

    const visibleIds = layout.order.filter((id) => !layout.hidden.includes(id));
    const hiddenIds = layout.order.filter((id) => layout.hidden.includes(id));

    const handleDragEnd = (event: DragEndEvent) => {
        const { active, over } = event;
        if (!over || active.id === over.id) return;
        const oldIdx = visibleIds.indexOf(active.id as HomeCardId);
        const newIdx = visibleIds.indexOf(over.id as HomeCardId);
        if (oldIdx < 0 || newIdx < 0) return;
        const nextVisible = arrayMove(visibleIds, oldIdx, newIdx);
        onChange({
            order: [...nextVisible, ...hiddenIds],
            hidden: layout.hidden,
        });
    };

    const moveVisible = (index: number, delta: -1 | 1) => {
        const target = index + delta;
        if (target < 0 || target >= visibleIds.length) return;
        const nextVisible = arrayMove(visibleIds, index, target);
        onChange({
            order: [...nextVisible, ...hiddenIds],
            hidden: layout.hidden,
        });
    };

    const hideCard = (id: HomeCardId) => {
        if (layout.hidden.includes(id)) return;
        onChange({
            order: layout.order,
            hidden: [...layout.hidden, id],
        });
    };

    const showCard = (id: HomeCardId) => {
        const nextHidden = layout.hidden.filter((h) => h !== id);
        const nextVisible = [...visibleIds, id];
        const remainingHidden = hiddenIds.filter((h) => h !== id);
        onChange({
            order: [...nextVisible, ...remainingHidden],
            hidden: nextHidden,
        });
    };

    const handleReset = () => {
        onChange(resetHomeLayout());
    };

    return (
        <div
            className="home-cust-overlay"
            role="dialog"
            aria-modal="true"
            aria-label="Ana Ekranı Düzenle"
            onClick={onClose}
        >
            <div className="home-cust-modal" onClick={(e) => e.stopPropagation()}>
                <div className="home-cust-header">
                    <div>
                        <h3>Ana Ekranı Düzenle</h3>
                        <p>Kartları sürükleyip sırala, istediğini ekle veya kaldır.</p>
                    </div>
                    <button
                        type="button"
                        className="home-cust-close"
                        onClick={onClose}
                        aria-label="Kapat"
                    >
                        <FiX />
                    </button>
                </div>

                <div className="home-cust-body">
                    <div className="home-cust-section">
                        <h4>Aktif Kartlar ({visibleIds.length})</h4>
                        {visibleIds.length === 0 ? (
                            <p className="home-cust-empty">
                                Hiç aktif kart yok. Aşağıdan kart ekleyebilirsin.
                            </p>
                        ) : (
                            <DndContext
                                sensors={sensors}
                                collisionDetection={closestCenter}
                                onDragEnd={handleDragEnd}
                            >
                                <SortableContext
                                    items={visibleIds}
                                    strategy={verticalListSortingStrategy}
                                >
                                    <div className="home-cust-list">
                                        {visibleIds.map((id, idx) => (
                                            <SortableHomeCardRow
                                                key={id}
                                                id={id}
                                                index={idx}
                                                total={visibleIds.length}
                                                onMoveUp={() => moveVisible(idx, -1)}
                                                onMoveDown={() => moveVisible(idx, 1)}
                                                onRemove={() => hideCard(id)}
                                            />
                                        ))}
                                    </div>
                                </SortableContext>
                            </DndContext>
                        )}
                    </div>

                    {hiddenIds.length > 0 && (
                        <div className="home-cust-section">
                            <h4>Eklenebilir Kartlar ({hiddenIds.length})</h4>
                            <div className="home-cust-list">
                                {hiddenIds.map((id) => {
                                    const def = HOME_CARDS_REGISTRY[id];
                                    return (
                                        <div key={id} className="home-cust-row addable">
                                            <div className="home-cust-meta">
                                                <strong>{def.title}</strong>
                                                <span>{def.description}</span>
                                            </div>
                                            <button
                                                type="button"
                                                className="home-cust-add-btn"
                                                onClick={() => showCard(id)}
                                            >
                                                <FiPlus /> Ekle
                                            </button>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    )}
                </div>

                <div className="home-cust-footer">
                    <button
                        type="button"
                        className="home-cust-reset-btn"
                        onClick={handleReset}
                    >
                        <FiRotateCcw /> Varsayılana Sıfırla
                    </button>
                    <button
                        type="button"
                        className="home-cust-done-btn"
                        onClick={onClose}
                    >
                        Tamam
                    </button>
                </div>
            </div>
        </div>
    );
}
