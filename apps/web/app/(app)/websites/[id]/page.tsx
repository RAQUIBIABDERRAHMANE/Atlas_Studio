import { Builder } from '@/components/builder';

export default async function WebsiteBuilderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <Builder id={id} />;
}
