// Copyright (c) 2026 Ruihang Li and the Zoro Team
// Licensed under the AGPL-3.0 license.
// See LICENSE file in the project root for full license information.

import type { FeedItemResponse } from "@/lib/commands";
import { convertFileSrc } from "@tauri-apps/api/core";

const VIDEO_EXTS = new Set(["mp4", "webm", "mov", "qt"]);

const ANIM_EXTS = new Set(["gif", "webp"]);

function urlExtension(url: string): string {
	const path = url.split("?")[0];
	const dot = path.lastIndexOf(".");
	return dot >= 0 ? path.slice(dot + 1).toLowerCase() : "";
}

interface MediaInfo {
	src: string;
	type: "image" | "video" | "gif";
}

export function resolveMedia(item: FeedItemResponse): MediaInfo | null {
	if (item.media_urls.length > 0) {
		const url = item.media_urls[0];
		const ext = urlExtension(url);
		if (VIDEO_EXTS.has(ext)) return { src: url, type: "video" };
		if (ANIM_EXTS.has(ext)) return { src: url, type: "gif" };
		return { src: url, type: "image" };
	}
	if (item.cached_thumbnail_path) {
		return { src: convertFileSrc(item.cached_thumbnail_path), type: "image" };
	}
	if (item.thumbnail_url) {
		return { src: item.thumbnail_url, type: "image" };
	}
	return null;
}

export function FeedMedia({
	media,
	className,
}: { media: MediaInfo; className?: string }) {
	if (media.type === "video") {
		return (
			<video
				src={media.src}
				className={className}
				muted
				loop
				playsInline
				autoPlay
			/>
		);
	}
	return <img src={media.src} alt="" className={className} loading="lazy" />;
}
