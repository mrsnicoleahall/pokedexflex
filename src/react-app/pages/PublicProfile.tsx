// src/react-app/pages/PublicProfile.tsx
//
// Public trainer profile at /u/:handle (Flex Phase F). Ungated +
// unauthenticated: registered outside AppLayout, fetched via the public
// GET /api/u/:handle endpoint, which never returns email or private data. A
// missing handle OR a private profile both come back as null (the server
// makes them indistinguishable) and render the same "not found" state. Its
// own minimal header (wordmark link home + theme toggle) — deliberately NO
// AccountMenu, so no account-only chrome leaks onto a public page.

import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useAuth } from "../auth/AuthProvider";
import {
	deleteWallPost,
	fetchPublicProfile,
	fetchWall,
	postToWall,
	uploadAvatar,
	type PublicProfileDto,
	type WallPost,
} from "../api";
import { Avatar } from "../components/Avatar";
import { FavoritesStrip } from "../components/FavoritesStrip";
import { PublicHeader } from "../components/PublicHeader";
import { TrainerCard } from "../components/TrainerCard";
import { PATHS, publicProfilePath, versusPath } from "../routes";

type LoadState =
	| { status: "loading" }
	| { status: "not_found" }
	| { status: "error" }
	| { status: "ok"; profile: PublicProfileDto };

export function PublicProfile() {
	const { handle } = useParams<{ handle: string }>();
	const [state, setState] = useState<LoadState>({ status: "loading" });

	useEffect(() => {
		let cancelled = false;
		setState({ status: "loading" });
		fetchPublicProfile(handle ?? "")
			.then((profile) => {
				if (cancelled) return;
				setState(profile ? { status: "ok", profile } : { status: "not_found" });
			})
			.catch(() => {
				if (!cancelled) setState({ status: "error" });
			});
		return () => {
			cancelled = true;
		};
	}, [handle]);

	return (
		<div className="app">
			<PublicHeader />
			<div className="container page">
				{state.status === "loading" && <p className="state__title">Loading…</p>}

				{state.status === "not_found" && (
					<div className="state">
						<p className="state__title">Trainer not found</p>
						<p className="state__hint">
							This profile doesn't exist or is private.{" "}
							<Link to={PATHS.home}>Back to PokéDexFlex</Link>
						</p>
					</div>
				)}

				{state.status === "error" && (
					<div className="state">
						<p className="state__title">Something went wrong</p>
						<p className="state__hint">
							Couldn't load this profile. <Link to={PATHS.home}>Back to PokéDexFlex</Link>
						</p>
					</div>
				)}

				{state.status === "ok" && <PublicProfileBody profile={state.profile} />}
			</div>
		</div>
	);
}

function PublicProfileBody({ profile: initial }: { profile: PublicProfileDto }) {
	const { user, refresh } = useAuth();
	const [profile, setProfile] = useState(initial);
	const [avatarVersion, setAvatarVersion] = useState(0);
	const isOwner = user?.handle != null && user.handle === profile.handle;
	const canCompare = user?.handle != null && user.handle !== profile.handle;

	// Keep in sync if the route/profile prop changes (navigating between handles).
	useEffect(() => {
		setProfile(initial);
		setAvatarVersion(0);
	}, [initial]);

	async function onPhotoSelected(file: File) {
		try {
			await uploadAvatar(file);
			// Re-fetch so hasAvatar flips true on first upload; bump the version to
			// cache-bust the <img> when replacing an existing photo.
			const fresh = await fetchPublicProfile(profile.handle);
			if (fresh) setProfile(fresh);
			setAvatarVersion((v) => v + 1);
			await refresh(); // update the signed-in chrome (AccountMenu / Home)
		} catch {
			/* keep the current card; the picker can be retried */
		}
	}

	return (
		<>
			<TrainerCard
				profile={profile}
				editable={isOwner}
				avatarVersion={avatarVersion}
				onPhotoSelected={onPhotoSelected}
			/>

			{canCompare && (
				<Link
					className="button button--primary public-profile__compare"
					to={versusPath(user!.handle!, profile.handle)}
				>
					Compare with me
				</Link>
			)}

			<FavoritesStrip favorites={profile.favorites} />

			<ShareRow handle={profile.handle} />

			<TrainerWall handle={profile.handle} trainerName={profile.displayName ?? `@${profile.handle}`} />
		</>
	);
}

function ShareRow({ handle }: { handle: string }) {
	const [copied, setCopied] = useState(false);
	async function copy() {
		try {
			await navigator.clipboard.writeText(`${window.location.origin}${publicProfilePath(handle)}`);
			setCopied(true);
			window.setTimeout(() => setCopied(false), 1500);
		} catch {
			/* clipboard unavailable; no-op */
		}
	}
	return (
		<div className="trainer-share">
			<button type="button" className="button" onClick={copy}>
				{copied ? "Copied!" : "Copy link"}
			</button>
		</div>
	);
}

function relativeTime(ts: number, now: number): string {
	const s = Math.max(1, Math.round((now - ts) / 1000));
	if (s < 60) return "just now";
	const m = Math.round(s / 60);
	if (m < 60) return `${m}m ago`;
	const h = Math.round(m / 60);
	if (h < 24) return `${h}h ago`;
	const d = Math.round(h / 24);
	return d < 7 ? `${d}d ago` : new Date(ts).toLocaleDateString();
}

function TrainerWall({ handle, trainerName }: { handle: string; trainerName: string }) {
	const { user } = useAuth();
	const [posts, setPosts] = useState<WallPost[]>([]);
	const [loaded, setLoaded] = useState(false);
	const [body, setBody] = useState("");
	const [posting, setPosting] = useState(false);
	const now = Date.now();

	useEffect(() => {
		let cancelled = false;
		fetchWall(handle)
			.then((r) => {
				if (!cancelled) setPosts(r.posts);
			})
			.catch(() => {
				/* wall is optional chrome; ignore load errors */
			})
			.finally(() => {
				if (!cancelled) setLoaded(true);
			});
		return () => {
			cancelled = true;
		};
	}, [handle]);

	async function submit(e: React.FormEvent) {
		e.preventDefault();
		const text = body.trim();
		if (!text) return;
		setPosting(true);
		try {
			await postToWall(handle, text);
			setBody("");
			const r = await fetchWall(handle);
			setPosts(r.posts);
		} catch {
			/* leave the text so the user can retry */
		} finally {
			setPosting(false);
		}
	}

	async function remove(id: string) {
		const prev = posts;
		setPosts((p) => p.filter((x) => x.id !== id));
		deleteWallPost(id).catch(() => setPosts(prev));
	}

	return (
		<section className="wall" aria-label={`${trainerName}'s wall`}>
			<h2 className="ribbon-section__title">Wall</h2>

			{user ? (
				<form className="wall__compose" onSubmit={submit}>
					<textarea
						className="input input--full wall__input"
						rows={2}
						maxLength={500}
						placeholder={`Leave ${trainerName} a message…`}
						value={body}
						onChange={(e) => setBody(e.target.value)}
						aria-label="Write a wall post"
					/>
					<button type="submit" className="button button--primary" disabled={posting || !body.trim()}>
						{posting ? "Posting…" : "Post"}
					</button>
				</form>
			) : (
				<p className="state__hint">Sign in to leave a message on this wall.</p>
			)}

			{loaded && posts.length === 0 && (
				<p className="state__hint wall__empty">No posts yet. Be the first to say something.</p>
			)}

			<ul className="wall__list">
				{posts.map((p) => (
					<li className="wall__item" key={p.id}>
						<Avatar
							userId={p.authorUserId}
							displayName={p.authorName}
							hasAvatar={p.authorHasAvatar}
							size="sm"
						/>
						<div className="wall__body">
							<p className="wall__meta">
								{p.authorHandle ? (
									<Link className="wall__author" to={publicProfilePath(p.authorHandle)}>
										{p.authorName ?? `@${p.authorHandle}`}
									</Link>
								) : (
									<span className="wall__author">{p.authorName ?? "Trainer"}</span>
								)}
								<span className="wall__time">{relativeTime(p.createdAt, now)}</span>
								{p.canDelete && (
									<button
										type="button"
										className="wall__delete"
										aria-label="Delete post"
										title="Delete"
										onClick={() => remove(p.id)}
									>
										✕
									</button>
								)}
							</p>
							<p className="wall__text">{p.body}</p>
						</div>
					</li>
				))}
			</ul>
		</section>
	);
}
