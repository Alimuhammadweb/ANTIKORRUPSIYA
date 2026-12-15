import { ArticleEditor, type EditorSearchParams } from "@/components/admin/article-editor";

/** Edit one article (/admin/articles/<id>). Creating is a separate, explicit route: ../new/page.tsx. */
export default async function EditArticle({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<EditorSearchParams> }) {
  const { id } = await params;
  return <ArticleEditor rawId={id} searchParams={searchParams} />;
}
