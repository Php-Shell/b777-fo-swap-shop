"use client";

import { motion } from "framer-motion";

const TRANSITION = {
  type: "spring" as const,
  stiffness: 280,
  damping: 18,
  mass: 0.3
};

function Digit({ value }: { value: number }) {
  return (
    <span
      className="relative inline-flex align-baseline leading-none tabular-nums"
      style={{ width: "1ch", height: "1em", overflow: "hidden" }}
    >
      <motion.span
        className="flex flex-col items-center"
        style={{ height: "10em" }}
        initial={{ y: "0%" }}
        animate={{ y: `${-value * 10}%` }}
        transition={TRANSITION}
      >
        {Array.from({ length: 10 }, (_, digit) => (
          <span
            key={digit}
            className="flex shrink-0 items-center justify-center leading-none"
            style={{ height: "1em", width: "1ch" }}
          >
            {digit}
          </span>
        ))}
      </motion.span>
    </span>
  );
}

type SlidingNumberProps = {
  value: number;
  padStart?: boolean;
  minDigits?: number;
  decimalSeparator?: string;
  className?: string;
};

export function SlidingNumber({
  value,
  padStart = false,
  minDigits = 1,
  decimalSeparator = ".",
  className = ""
}: SlidingNumberProps) {
  const absValue = Math.abs(value);
  const [integerPart, decimalPart] = absValue.toString().split(".");
  const integerValue = parseInt(integerPart, 10);
  const targetDigits = Math.max(minDigits, String(integerValue).length);
  const paddedInteger =
    padStart && integerValue < 10
      ? `0${integerPart}`
      : integerPart.padStart(targetDigits, "0");
  const integerDigits = paddedInteger.split("");

  return (
    <span
      className={`inline-flex items-center leading-none ${className}`}
      aria-label={String(value)}
    >
      {value < 0 && "-"}
      {integerDigits.map((digit, index) => (
        <Digit key={`pos-${integerDigits.length - index}`} value={Number(digit)} />
      ))}
      {decimalPart && (
        <>
          <span>{decimalSeparator}</span>
          {decimalPart.split("").map((digit, index) => (
            <Digit key={`decimal-${index}`} value={Number(digit)} />
          ))}
        </>
      )}
    </span>
  );
}

export default SlidingNumber;
