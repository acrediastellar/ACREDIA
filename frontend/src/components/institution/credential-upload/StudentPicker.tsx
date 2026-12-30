'use client';

import { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { Loader2, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/lib/client/apiClient';
import { captureException } from '@/lib/debug';
import type { InstitutionStudent } from '@/lib/institutionStudent';

const SEARCH_DELAY_MS = 250;

interface StudentPickerProps {
    student: InstitutionStudent | null;
    onChange: (student: InstitutionStudent | null) => void;
}

function details(student: InstitutionStudent) {
    return [student.email, student.studentRef && `ID ${student.studentRef}`].filter(Boolean).join(' · ');
}

/** Finds a student on the institution's own list and picks one. */
export function StudentPicker({ student, onChange }: StudentPickerProps) {
    const [query, setQuery] = useState('');
    const [open, setOpen] = useState(false);
    const [active, setActive] = useState(0);
    const [result, setResult] = useState<
        { query: string; students: InstitutionStudent[]; total: number } | { query: string; error: true } | null
    >(null);
    const inputRef = useRef<HTMLInputElement>(null);
    const refocus = useRef(false);
    const listId = useId();

    useEffect(() => {
        if (student || !open) return;
        let current = true;
        const timer = setTimeout(async () => {
            try {
                const data = await api.get<{ students: InstitutionStudent[]; total: number }>(
                    '/api/institution/students',
                    { search: query.trim(), status: 'current' },
                );
                if (current) setResult({ query, students: data.students.slice(0, 8), total: data.total });
            } catch (error) {
                captureException(error, { context: 'StudentPicker' });
                if (current) setResult({ query, error: true });
            }
        }, SEARCH_DELAY_MS);
        return () => {
            current = false;
            clearTimeout(timer);
        };
    }, [query, open, student]);

    // "Change" replaces the button that had focus with the search box.
    useEffect(() => {
        if (!student && refocus.current) {
            refocus.current = false;
            inputRef.current?.focus();
        }
    }, [student]);

    if (student) {
        return (
            <div className="space-y-1.5">
                <p className="text-sm font-medium text-foreground">Student</p>
                <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-secondary/40 p-3">
                    <div className="min-w-0">
                        <p className="font-medium text-foreground">{student.name}</p>
                        <p className="break-words text-sm text-muted-foreground">{details(student)}</p>
                    </div>
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        aria-label="Choose a different student"
                        onClick={() => {
                            refocus.current = true;
                            onChange(null);
                        }}
                    >
                        Change
                    </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                    The credential shows this name. If it is wrong, correct it under{' '}
                    <Link href="/dashboard/students" className="text-primary underline">
                        Students
                    </Link>{' '}
                    first.
                </p>
            </div>
        );
    }

    const loading = result?.query !== query;
    const students = result && 'students' in result ? result.students : [];
    const total = result && 'total' in result ? result.total : 0;

    const pick = (picked: InstitutionStudent) => {
        onChange(picked);
        setQuery('');
        setResult(null);
        setOpen(false);
        setActive(0);
    };

    const handleKeyDown = (event: React.KeyboardEvent) => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setOpen(true);
            if (students.length === 0) return;
            const step = event.key === 'ArrowDown' ? 1 : -1;
            setActive((active + step + students.length) % students.length);
        } else if (event.key === 'Enter' && open) {
            // Never submits the form from the search box.
            event.preventDefault();
            if (!loading && students[active]) pick(students[active]);
        } else if (event.key === 'Escape') {
            setOpen(false);
        }
    };

    return (
        <div className="space-y-1.5">
            <Label htmlFor="student">Student *</Label>
            <div
                className="relative"
                onBlur={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
                }}
            >
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                    ref={inputRef}
                    id="student"
                    role="combobox"
                    aria-expanded={open}
                    aria-controls={listId}
                    aria-autocomplete="list"
                    aria-activedescendant={open && students[active] ? `${listId}-${active}` : undefined}
                    autoComplete="off"
                    className="pl-9"
                    placeholder="Search by name, email or student ID"
                    value={query}
                    onChange={(event) => {
                        setQuery(event.target.value);
                        setActive(0);
                        setOpen(true);
                    }}
                    onFocus={() => setOpen(true)}
                    onKeyDown={handleKeyDown}
                />
                {open && (
                    <div className="absolute z-20 mt-1 w-full overflow-hidden rounded-lg border border-border bg-card shadow-lg">
                        <ul id={listId} role="listbox" aria-label="Students" className="max-h-72 overflow-y-auto">
                            {students.map((item, index) => (
                                // The search box handles the keyboard (arrows and Enter).
                                // eslint-disable-next-line jsx-a11y/click-events-have-key-events
                                <li
                                    key={item.id}
                                    id={`${listId}-${index}`}
                                    role="option"
                                    aria-selected={index === active}
                                    className={`cursor-pointer px-3 py-2 ${index === active ? 'bg-secondary' : ''}`}
                                    onMouseEnter={() => setActive(index)}
                                    // Keeps focus in the search box until the click is handled.
                                    onMouseDown={(event) => event.preventDefault()}
                                    onClick={() => pick(item)}
                                >
                                    <p className="text-sm font-medium text-foreground">{item.name}</p>
                                    <p className="break-words text-xs text-muted-foreground">{details(item)}</p>
                                </li>
                            ))}
                        </ul>
                        <div className="px-3 py-2 text-xs text-muted-foreground empty:hidden" role="status">
                            {loading ? (
                                <span className="inline-flex items-center gap-2">
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> Searching…
                                </span>
                            ) : result && 'error' in result ? (
                                'We could not load your students. Try again.'
                            ) : students.length === 0 ? (
                                <>
                                    {query.trim() ? 'No student matches. ' : 'You have no students yet. '}
                                    <Link href="/dashboard/students" className="text-primary underline">
                                        Add a student
                                    </Link>
                                </>
                            ) : total > students.length ? (
                                `Showing ${students.length} of ${total}. Type more to narrow it down.`
                            ) : null}
                        </div>
                    </div>
                )}
            </div>
            <p className="text-xs text-muted-foreground">Only students on your Students list can receive a credential.</p>
        </div>
    );
}
