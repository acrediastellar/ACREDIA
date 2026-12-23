'use client';

import { useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { Input } from '@/components/ui/input';

const SEARCH_DELAY_MS = 400;

/**
 * A search box that searches shortly after the person stops typing, or at once
 * on Enter. `value` is the search now applied; clearing it empties the box.
 */
export function ListSearchInput({
    value,
    placeholder,
    onSearch,
}: {
    value: string;
    placeholder: string;
    onSearch: (term: string) => void;
}) {
    const [text, setText] = useState(value);
    const requested = useRef(value);
    // Searches asked for that `value` has not caught up with. When one of them
    // arrives it must not overwrite what has been typed since; any other value
    // came from elsewhere (Clear filters, the Back button) and is followed.
    const pending = useRef(new Set<string>());
    const onSearchRef = useRef(onSearch);
    useEffect(() => {
        onSearchRef.current = onSearch;
    }, [onSearch]);

    useEffect(() => {
        if (value === requested.current) {
            pending.current.clear();
            return;
        }
        if (pending.current.delete(value)) return;
        requested.current = value;
        setText(value);
    }, [value]);

    const apply = (term: string) => {
        if (term === requested.current) return;
        requested.current = term;
        pending.current.add(term);
        onSearchRef.current(term);
    };

    useEffect(() => {
        const timer = setTimeout(() => apply(text.trim()), SEARCH_DELAY_MS);
        return () => clearTimeout(timer);
    }, [text]);

    return (
        <div className="relative min-w-[200px] flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
                type="search"
                aria-label={placeholder}
                placeholder={placeholder}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                    if (e.key === 'Enter') apply(text.trim());
                }}
                className="pl-9"
            />
        </div>
    );
}
