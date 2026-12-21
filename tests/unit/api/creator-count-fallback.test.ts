import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({
  rows: {} as Record<string, Row[]>,
  rpcError: true,
  adminTables: [] as string[],
  adminCreated: 0,
}));
function query(table: string) {
  const predicates: ((row: Row) => boolean)[] = [];
  let offset = 0;
  let count = Number.POSITIVE_INFINITY;
  const builder = {
    select: () => builder,
    eq: (key: string, value: unknown) => {
      predicates.push((row) => row[key] === value);
      return builder;
    },
    is: (key: string, value: unknown) => {
      predicates.push((row) => row[key] === value);
      return builder;
    },
    in: (key: string, values: unknown[]) => {
      predicates.push((row) => values.includes(row[key]));
      return builder;
    },
    order: () => builder,
    limit: (value: number) => {
      count = value;
      return builder;
    },
    range: (from: number, to: number) => {
      offset = from;
      count = to - from + 1;
      return builder;
    },
    then: (resolve: (value: unknown) => unknown) =>
      Promise.resolve({
        data: (state.rows[table] ?? [])
          .filter((row) => predicates.every((predicate) => predicate(row)))
          .slice(offset, offset + count),
        error: null,
      }).then(resolve),
  };
  return builder;
}
vi.mock("@/lib/supabase-route", () => ({
  getSupabaseRouteHandlerClient: async () => ({ from: query }),
}));
vi.mock("@/lib/supabase-admin", () => ({
  getSupabaseAdminClient: () => {
    state.adminCreated++;
    return {
      from: (table: string) => {
        state.adminTables.push(table);
        return query(table);
      },
      rpc: async () =>
        state.rpcError
          ? { data: null, error: { message: "fixture RPC unavailable" } }
          : { data: [{ creator_id: "creator", follower_count: 7, post_count: 23 }], error: null },
    };
  },
}));
import { GET } from "@/app/api/creators/directory/route";

const approved = (creator = "creator"): Row => ({
  creator_id: creator,
  review_status: "approved",
  deleted_at: null,
  archived_at: null,
});
const request = () => GET(new NextRequest("http://localhost/api/creators/directory?sort=trending"));
describe("creator directory count fallback", () => {
  beforeEach(() => {
    state.rpcError = true;
    state.adminTables = [];
    state.adminCreated = 0;
    state.rows = {
      public_creator_profiles: [
        { id: "creator", display_name: "Creator", avatar_url: null, bio: null },
      ],
      follows: [{ creator_id: "creator" }, { creator_id: "creator" }, { creator_id: "other" }],
      posts: [
        approved(),
        { ...approved(), archived_at: "2026-12-21T00:00:00Z" },
        { ...approved(), review_status: "pending" },
        { ...approved(), deleted_at: "2026-01-01T00:00:00Z" },
        approved("other"),
      ],
    };
  });
  it("counts only approved non-deleted posts and only requested creators when RPC is unavailable", async () => {
    const response = await request();
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result.creators).toHaveLength(1);
    expect(result.creators[0]).toMatchObject({ id: "creator", follower_count: 2, post_count: 1 });
  });
  it("preserves those filters across multiple fallback pages", async () => {
    state.rows.posts = [
      ...Array.from({ length: 1002 }, () => approved()),
      ...Array.from({ length: 1001 }, () => ({ ...approved(), review_status: "pending" })),
      ...Array.from({ length: 1001 }, () => ({
        ...approved(),
        deleted_at: "2026-01-01T00:00:00Z",
      })),
    ];
    const result = await (await request()).json();
    expect(result.creators[0].post_count).toBe(1002);
    expect(state.adminTables.filter((table) => table === "posts")).toHaveLength(2);
  });
  it("preserves successful aggregate responses without reading raw fallback rows", async () => {
    state.rpcError = false;
    const result = await (await request()).json();
    expect(result.creators[0]).toMatchObject({ follower_count: 7, post_count: 23 });
    expect(state.adminTables).toEqual([]);
  });
  it("does not create an admin client or query counts for an empty public directory", async () => {
    state.rows.public_creator_profiles = [];
    const result = await (await request()).json();
    expect(result.creators).toEqual([]);
    expect(state.adminCreated).toBe(0);
    expect(state.adminTables).toEqual([]);
  });
});
