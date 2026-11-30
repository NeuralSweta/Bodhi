
import { Link } from 'react-router-dom';
import { GitBranch, ArrowLeft } from 'lucide-react';

export default function NotFoundPage() {
    return (
        <main className="not-found">
            <GitBranch size={34} className="not-found-icon" />

            <p className="eyebrow">404 — PAGE NOT FOUND</p>

            <h1>Lost in the codebase?</h1>

            <p>
                This page doesn't exist. Return to Bodhi and continue exploring.
            </p>

            <Link to="/" className="btn-primary">
                <ArrowLeft size={16} />
                Back to home
            </Link>
        </main>
    );
}
