import { useId } from "react";
import { cn } from "~/lib/utils";

export type BrokerIconId = "ibkr" | "longbridge" | "robinhood" | "moomoo";

interface BrokerIconProps {
  broker: BrokerIconId;
  size?: number;
  className?: string;
}

/**
 * Renders a crisp vector icon badge for supported broker connectors
 * (IBKR, Longbridge, Robinhood, Moomoo).
 */
export function BrokerIcon({ broker, size = 24, className }: BrokerIconProps) {
  const gradientId = useId();
  const commonProps = {
    width: size,
    height: size,
    viewBox: "0 0 32 32",
    fill: "none",
    "aria-hidden": true as const,
    className: cn("shrink-0 rounded-lg shadow-xs", className),
  };

  switch (broker) {
    case "ibkr":
      return (
        <svg {...commonProps}>
          <rect width="32" height="32" rx="8" fill="#D81E28" />
          <path d="M9 24V13.5L19.5 7.5V24H9Z" fill="#FFFFFF" />
          <circle cx="22.5" cy="11.5" r="2.75" fill="#FFFFFF" />
          <path d="M9 24L19.5 14V24H9Z" fill="#991B1B" fillOpacity="0.22" />
        </svg>
      );
    case "longbridge":
      return (
        <svg {...commonProps}>
          <defs>
            <linearGradient
              id={gradientId}
              x1="2"
              y1="2"
              x2="30"
              y2="30"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor="#1D4ED8" />
              <stop offset="100%" stopColor="#0891B2" />
            </linearGradient>
          </defs>
          <rect width="32" height="32" rx="8" fill={`url(#${gradientId})`} />
          <path d="M6.5 21.5H25.5" stroke="#FFFFFF" strokeWidth="2.2" strokeLinecap="round" />
          <path
            d="M8.5 21.5C9.5 15.5 12.5 12 16 12C19.5 12 22.5 15.5 23.5 21.5"
            stroke="#FFFFFF"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
          <path
            d="M12.5 21.5V13.2M19.5 21.5V13.2M16 12V9.5"
            stroke="#BAE6FD"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
      );
    case "robinhood":
      return (
        <svg {...commonProps}>
          <rect width="32" height="32" rx="8" fill="#00C805" />
          <path
            d="M22.8 8.2C17.4 8.6 13.1 12.1 10.6 17.6L8.8 23.6L14.6 21.6C19.9 19.2 22.6 14.3 22.8 8.2Z"
            fill="#FFFFFF"
          />
          <path d="M9.2 23.2L19.4 12.2" stroke="#00C805" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );
    case "moomoo":
      return (
        <svg {...commonProps}>
          <rect width="32" height="32" rx="8" fill="#FF6B00" />
          <path
            d="M7.5 11.2C7.5 14.5 9.8 16.5 12.2 16.9V20.5C12.2 22.4 13.9 23.8 16 23.8C18.1 23.8 19.8 22.4 19.8 20.5V16.9C22.2 16.5 24.5 14.5 24.5 11.2C24.5 10.4 23.9 9.8 23.1 9.8C22.4 9.8 21.9 10.3 21.7 11C21.2 12.5 20.1 13.4 18.4 13.6H13.6C11.9 13.4 10.8 12.5 10.3 11C10.1 10.3 9.6 9.8 8.9 9.8C8.1 9.8 7.5 10.4 7.5 11.2Z"
            fill="#FFFFFF"
          />
          <circle cx="14.1" cy="18.2" r="1.15" fill="#FF6B00" />
          <circle cx="17.9" cy="18.2" r="1.15" fill="#FF6B00" />
        </svg>
      );
  }
}
