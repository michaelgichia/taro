"use client";

import {
  SegmentedControl,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip";

type Option = { value: string; label: string };

export function Segments({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: Option[];
  onChange: (value: string | null) => void;
}) {
  return (
    <SegmentedControl
      aria-label={label}
      value={value}
      onValueChange={onChange}
      className="inline-flex flex-wrap gap-1 rounded-md border border-control p-1"
    >
      {options.map((option) => (
        <SegmentedControlItem
          key={option.value}
          value={option.value}
          className="segment"
        >
          {option.label}
        </SegmentedControlItem>
      ))}
    </SegmentedControl>
  );
}

export function FilterSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: Option[];
  onChange: (value: string | null) => void;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <div className="grid min-w-28 gap-1">
        <SelectLabel className="eyebrow">{label}</SelectLabel>
        <SelectTrigger className="button min-w-0 max-w-64 justify-between text-left">
          <SelectValue className="truncate" />
          <span aria-hidden="true">⌄</span>
        </SelectTrigger>
      </div>
      <SelectContent className="popup-list">
        {options.map((option) => (
          <SelectItem
            className="popup-option"
            key={option.value}
            value={option.value}
          >
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function Hint({
  label,
  children,
  className,
}: {
  label: string;
  children: string;
  className?: string;
}) {
  return (
    <Tooltip type="description">
      <TooltipTrigger className={className}>{label}</TooltipTrigger>
      <TooltipContent className="hint">{children}</TooltipContent>
    </Tooltip>
  );
}
