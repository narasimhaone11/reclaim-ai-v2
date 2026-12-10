import {
  Backpack,
  Glasses,
  HeartPulse,
  IdCard,
  KeyRound,
  Package,
  Shirt,
  Smartphone,
  Watch,
} from 'lucide-react';
import type { ItemCategory } from '../../shared/constants/domain.ts';

interface CategoryIconProps {
  category: ItemCategory;
  className?: string;
}

export function CategoryIcon({
  category,
  className = 'h-5 w-5 text-[#087F73]',
}: CategoryIconProps) {
  switch (category) {
    case 'electronics':
      return <Smartphone className={className} aria-hidden="true" />;
    case 'accessories':
      return <Glasses className={className} aria-hidden="true" />;
    case 'documents_id':
      return <IdCard className={className} aria-hidden="true" />;
    case 'keys':
      return <KeyRound className={className} aria-hidden="true" />;
    case 'bags_luggage':
      return <Backpack className={className} aria-hidden="true" />;
    case 'clothing':
      return <Shirt className={className} aria-hidden="true" />;
    case 'jewelry_watches':
      return <Watch className={className} aria-hidden="true" />;
    case 'medical_assistive':
      return <HeartPulse className={className} aria-hidden="true" />;
    case 'other':
    default:
      return <Package className={className} aria-hidden="true" />;
  }
}
