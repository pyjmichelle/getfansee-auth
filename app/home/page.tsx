import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { cache } from "react";

export const metadata: Metadata = {
  title: "Home — GetFanSee",
  description: "Discover exclusive content from your favorite creators on GetFanSee.",
  robots: { index: false, follow: false },
};
import { ensureProfile, getCurrentUser } from "@/lib/auth-server";
import { getProfile } from "@/lib/profile-server";
import { listFeed } from "@/lib/posts";
import { type Post } from "@/lib/types";
import { canViewPost } from "@/lib/paywall";
import { HomeFeedClient } from "./components/HomeFeedClient";

// listFeed 本地去重（非共享调用点，getCurrentUser/getProfile 已在各自模块内
// 用 React.cache() 包装，跨 layout/page 共享同一份请求内缓存，此处无需再包一层）。
const getCachedFeed = cache(listFeed);

export default async function HomePage() {
  const user = await getCurrentUser();

  if (!user) {
    redirect("/auth");
  }

  // 使用已解析的 user，避免 ensureProfile 内部重复 getCurrentUser 请求。
  await ensureProfile(user);

  // 3. 获取用户 profile（已在模块内缓存）
  const userProfile = await getProfile(user.id);
  if (!userProfile) {
    redirect("/auth");
  }

  // 4. 获取 feed 数据（使用缓存版本）
  // A successful empty feed stays empty; every failed lookup remains visible.
  let posts: Post[] = [];
  let feedUnavailable = false;
  try {
    posts = await getCachedFeed(20);
  } catch (err) {
    console.error("[home] listFeed error", err);
    feedUnavailable = true;
  }

  // 5. 在服务端检查每个 post 的可见性状态（并行执行，避免异步瀑布流）
  const unlockedStates = new Map<string, boolean>();

  // 先处理不需要异步检查的 posts（creator 本人和免费内容）
  const postsToCheck: Array<{ post: Post; index: number }> = [];
  posts.forEach((post, index) => {
    // The server projection can deny even an owner's paid content. Never
    // replace an explicit locked DTO with the broad owner shortcut below.
    if (post.is_locked === true) {
      unlockedStates.set(post.id, false);
      return;
    }
    // 保留服务端未锁定内容的 Creator 本人访问
    if (post.creator_id === user.id) {
      unlockedStates.set(post.id, true);
    } else if (post.visibility === "free") {
      // 免费内容永远可见
      unlockedStates.set(post.id, true);
    } else {
      // 需要异步检查的 posts
      postsToCheck.push({ post, index });
    }
  });

  // 并行执行所有 canViewPost 检查（使用 Promise.all 避免瀑布流）
  if (postsToCheck.length > 0) {
    const checkPromises = postsToCheck.map(async ({ post }) => {
      try {
        const canView = await canViewPost(post.id, post.creator_id);
        return { postId: post.id, canView };
      } catch (err) {
        console.error("[home] canViewPost error", err);
        feedUnavailable = true;
        return { postId: post.id, canView: false };
      }
    });

    const results = await Promise.all(checkPromises);
    results.forEach(({ postId, canView }) => {
      unlockedStates.set(postId, canView);
    });
  }

  // 6. 传递数据给 Client Component
  return (
    <HomeFeedClient
      initialPosts={feedUnavailable ? [] : posts}
      feedUnavailable={feedUnavailable}
      initialUnlockedStates={unlockedStates}
      currentUser={{
        id: user.id,
        email: user.email || "",
        role: userProfile.role || "fan",
        user_metadata: {
          avatar_url: userProfile.avatar_url || undefined,
        },
        username: userProfile.display_name,
      }}
    />
  );
}
