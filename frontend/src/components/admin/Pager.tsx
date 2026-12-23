import { Button } from '@/components/ui/button';

export function Pager({
    page,
    pageSize,
    total,
    disabled,
    onChange,
}: {
    page: number;
    pageSize: number;
    total: number;
    disabled?: boolean;
    onChange: (page: number) => void;
}) {
    const pages = Math.max(1, Math.ceil(total / pageSize));
    if (pages === 1) return null;
    return (
        <nav aria-label="Pages" className="flex items-center justify-between gap-3">
            <Button
                variant="outline"
                size="sm"
                disabled={disabled || page <= 1}
                onClick={() => onChange(page - 1)}
            >
                Newer
            </Button>
            <span className="text-sm text-muted-foreground">
                Page {page} of {pages}
            </span>
            <Button
                variant="outline"
                size="sm"
                disabled={disabled || page >= pages}
                onClick={() => onChange(page + 1)}
            >
                Older
            </Button>
        </nav>
    );
}
