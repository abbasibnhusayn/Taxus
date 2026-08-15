import { FileText } from "lucide-react";
import { requireStaffContext } from "@/lib/tenant";
import { DocumentUploadForm } from "@/components/documents/upload-form";
import { GeneratedDocumentCard } from "@/components/documents/generated-card";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Table, Thead, Th, Tr, Td } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { formatDate } from "@/lib/utils";

export default async function DocumentsPage() {
  const { run, tenantId, isPrime } = await requireStaffContext();

  const [documents, categories, generated] = await Promise.all([
    run(
      (tx) => tx`
        select d.id, d.file_name, d.extraction_status, d.created_at,
               e.title as engagement_title, dc.name as category_name
        from documents d
        left join engagements e on e.id = d.engagement_id
        left join document_categories dc on dc.id = d.category_id
        where d.tenant_id = ${tenantId}
        order by d.created_at desc
        limit 100
      `
    ),
    run((tx) => tx`select id, name from document_categories where tenant_id = ${tenantId}`),
    run(
      (tx) => tx`
        select g.id, g.title, g.kind, g.format, g.status, g.created_at, g.instructions,
               g.reviewed_at, g.review_note, g.visible_to_client,
               c.legal_name as client_name, e.title as engagement_title,
               author.full_name as created_by_name, reviewer.full_name as reviewed_by_name
        from generated_documents g
        join clients c on c.id = g.client_id
        left join engagements e on e.id = g.engagement_id
        left join users author on author.id = g.created_by
        left join users reviewer on reviewer.id = g.reviewed_by
        where g.tenant_id = ${tenantId}
        order by g.created_at desc
        limit 25
      `
    ),
  ]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-semibold text-neutral-900">Documents</h1>
        <p className="text-sm text-neutral-700">
          Everything uploaded across the firm, and everything Taxus has prepared from it. To generate a
          document, open the client or engagement it belongs to.
        </p>
      </div>

      <DocumentUploadForm categories={categories as any[]} />

      {generated.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Recently prepared</CardTitle>
            <Badge color="neutral">{generated.length}</Badge>
          </CardHeader>
          <CardContent className="space-y-3">
            {(generated as any[]).map((doc) => (
              <GeneratedDocumentCard key={doc.id} doc={doc} isPrime={isPrime} showReview />
            ))}
          </CardContent>
        </Card>
      )}

      {!documents.length ? (
        <EmptyState icon={FileText} title="No documents yet" description="Upload a document to get started." />
      ) : (
        <Table>
          <Thead>
            <tr>
              <Th>File</Th>
              <Th>Category</Th>
              <Th>Engagement</Th>
              <Th>Extraction</Th>
              <Th>Uploaded</Th>
            </tr>
          </Thead>
          <tbody>
            {documents.map((d: any) => (
              <Tr key={d.id}>
                <Td className="font-medium text-neutral-900">{d.file_name}</Td>
                <Td>{d.category_name || "Uncategorized"}</Td>
                <Td>{d.engagement_title || "\u2014"}</Td>
                <Td>
                  <Badge color={d.extraction_status === "done" ? "success" : "neutral"}>
                    {d.extraction_status}
                  </Badge>
                </Td>
                <Td>{formatDate(d.created_at)}</Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}
