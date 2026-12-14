import VerifyPageClient from "./VerifyPageClient";

type VerifyPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const pickParam = (value: string | string[] | undefined) =>
  typeof value === "string" ? value : undefined;

export default async function VerifyPage(props: VerifyPageProps) {
  const searchParams = await props.searchParams;
  return (
    <VerifyPageClient
      query={{
        code: pickParam(searchParams.code),
        token: pickParam(searchParams.token),
        type: pickParam(searchParams.type),
        error: pickParam(searchParams.error),
        error_description: pickParam(searchParams.error_description),
        email: pickParam(searchParams.email),
      }}
    />
  );
}
