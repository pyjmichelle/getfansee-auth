// Only the provider SDK transport is replaced. lib/storage.ts remains real.
// This endpoint is Playwright interception, never a production/Supabase route.
export function getSupabaseBrowserClient() {
  return {
    storage: {
      from(bucket: string) {
        return {
          async uploadToSignedUrl(
            path: string,
            token: string,
            file: File,
            options: { contentType: string; cacheControl: string }
          ) {
            const response = await fetch("/__qa_sdk_upload", {
              method: "POST",
              headers: {
                "Content-Type": options.contentType,
                "X-QA-Bucket": bucket,
                "X-QA-Path": path,
                "X-QA-Token": token,
                "X-QA-Cache-Control": options.cacheControl,
              },
              body: file,
            });
            return { error: response.ok ? null : { message: "Synthetic SDK transfer failure" } };
          },
        };
      },
    },
  };
}
