import {
  Bike,
  BookOpen,
  Brain,
  Briefcase,
  Calendar,
  Car,
  Check,
  CircleDot,
  Clock,
  Coffee,
  Droplet,
  Dumbbell,
  Film,
  Flame,
  Footprints,
  Gamepad2,
  Gift,
  GraduationCap,
  Heart,
  House,
  Leaf,
  Mail,
  MapPin,
  Moon,
  Music,
  Palette,
  PartyPopper,
  Pencil,
  Phone,
  Pill,
  Plane,
  ShoppingCart,
  Sparkles,
  Star,
  Stethoscope,
  Sun,
  Target,
  Utensils,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react'

export type EntryIconKind = 'event' | 'task' | 'habit'

export interface IconOption {
  value: string
  label: string
  Icon: LucideIcon
}

/** Кураторский набор иконок lucide для записей календаря и привычек. */
export const ICON_OPTIONS: IconOption[] = [
  { value: 'calendar', label: 'Календарь', Icon: Calendar },
  { value: 'clock', label: 'Время', Icon: Clock },
  { value: 'briefcase', label: 'Работа', Icon: Briefcase },
  { value: 'graduation-cap', label: 'Учёба', Icon: GraduationCap },
  { value: 'dumbbell', label: 'Спорт', Icon: Dumbbell },
  { value: 'book-open', label: 'Чтение', Icon: BookOpen },
  { value: 'coffee', label: 'Отдых', Icon: Coffee },
  { value: 'utensils', label: 'Еда', Icon: Utensils },
  { value: 'heart', label: 'Здоровье', Icon: Heart },
  { value: 'stethoscope', label: 'Врач', Icon: Stethoscope },
  { value: 'pill', label: 'Лекарства', Icon: Pill },
  { value: 'moon', label: 'Сон', Icon: Moon },
  { value: 'sun', label: 'Утро', Icon: Sun },
  { value: 'house', label: 'Дом', Icon: House },
  { value: 'shopping-cart', label: 'Покупки', Icon: ShoppingCart },
  { value: 'wallet', label: 'Финансы', Icon: Wallet },
  { value: 'phone', label: 'Звонок', Icon: Phone },
  { value: 'mail', label: 'Почта', Icon: Mail },
  { value: 'users', label: 'Встреча', Icon: Users },
  { value: 'gift', label: 'Подарок', Icon: Gift },
  { value: 'party-popper', label: 'Праздник', Icon: PartyPopper },
  { value: 'music', label: 'Музыка', Icon: Music },
  { value: 'film', label: 'Кино', Icon: Film },
  { value: 'gamepad-2', label: 'Игры', Icon: Gamepad2 },
  { value: 'palette', label: 'Творчество', Icon: Palette },
  { value: 'pencil', label: 'Запись', Icon: Pencil },
  { value: 'plane', label: 'Поездка', Icon: Plane },
  { value: 'car', label: 'Машина', Icon: Car },
  { value: 'map-pin', label: 'Место', Icon: MapPin },
  { value: 'leaf', label: 'Природа', Icon: Leaf },
  { value: 'droplet', label: 'Вода', Icon: Droplet },
  { value: 'footprints', label: 'Прогулка', Icon: Footprints },
  { value: 'bike', label: 'Велосипед', Icon: Bike },
  { value: 'brain', label: 'Медитация', Icon: Brain },
  { value: 'sparkles', label: 'Привычка', Icon: Sparkles },
  { value: 'target', label: 'Цель', Icon: Target },
  { value: 'flame', label: 'Серия', Icon: Flame },
  { value: 'star', label: 'Важное', Icon: Star },
  { value: 'check', label: 'Готово', Icon: Check },
  { value: 'circle-dot', label: 'Другое', Icon: CircleDot },
]

const BY_VALUE = new Map(ICON_OPTIONS.map((option) => [option.value, option]))

const DEFAULT_VALUES: Record<EntryIconKind, string> = {
  event: 'calendar',
  task: 'check',
  habit: 'sparkles',
}

const FALLBACK: IconOption = {
  value: 'calendar',
  label: 'Календарь',
  Icon: Calendar,
}

/** Иконка по сохранённому имени; неизвестное имя и null заменяются дефолтом по типу. */
export function resolveIcon(
  value: string | null | undefined,
  kind: EntryIconKind,
): IconOption {
  const chosen = value ? BY_VALUE.get(value) : undefined
  if (chosen) return chosen

  return BY_VALUE.get(DEFAULT_VALUES[kind]) ?? FALLBACK
}
