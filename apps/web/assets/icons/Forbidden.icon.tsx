import { IconType } from '@types';
import { IconSizes } from 'config';

export function ForbiddenIcon({ size = 'xl' }: IconType) {
  return (
    <svg
      // RT-10: "xl" is not a valid svg length; map it to pixels like the other icons
      height={IconSizes[size]}
      width={IconSizes[size]}
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="#000000"
      strokeLinecap="round"
      strokeLinejoin="round"
      id="Forbid--Streamline-Tabler"
    >
      <desc>Forbid Streamline Icon: https://streamlinehq.com</desc>
      <path d="M3 12a9 9 0 1 0 18 0 9 9 0 1 0 -18 0" strokeWidth="2"></path>
      <path d="m9 9 6 6" strokeWidth="2"></path>
    </svg>
  );
}
