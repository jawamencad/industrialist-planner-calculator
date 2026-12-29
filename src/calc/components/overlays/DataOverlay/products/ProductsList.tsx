// @ts-nocheck
// Copied from the Industrialist Calculator (MIT) by tools/import-engine.mjs. Do not edit here.
import { GenericDataList } from '../shared/GenericDataList';

interface ProductsListProps {
  selectedProductId: string | null;
  onSelectProduct: (id: string | null) => void;
}

export function ProductsList({ selectedProductId, onSelectProduct }: ProductsListProps) {
  return (
    <GenericDataList type="product" selectedId={selectedProductId} onSelect={onSelectProduct} />
  );
}
