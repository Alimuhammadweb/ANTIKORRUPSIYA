import { ArticleEditor, type EditorSearchParams } from "@/components/admin/article-editor";

/** Create an article (/admin/articles/new, also /admin/articles/new?format=ANNOUNCEMENT). A static segment, so it never depends on the dynamic [id] route. */
export default function NewArticle({ searchParams }: { searchParams: Promise<EditorSearchParams> }) {
  return <ArticleEditor rawId="new" searchParams={searchParams} />;
}
