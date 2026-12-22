"use client";

import { useState } from "react";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const USUAL = [
  "IEEE Xplore",
  "ACM Digital Library",
  "Scopus",
  "Web of Science",
  "ScienceDirect",
  "Springer Link",
  "Semantic Scholar",
  "OpenAlex",
  "Google Scholar",
  "arXiv",
  "DBLP",
];
const OTHER = "Other";

/** Which database a search is for: one of the usual ones, or another by its name. */
export function DatabaseField({
  id,
  value,
  onChange,
}: {
  id?: string;
  value: string;
  onChange: (name: string) => void;
}) {
  const [other, setOther] = useState(value !== "" && !USUAL.includes(value));
  return (
    <div className="space-y-2">
      <Select
        value={other ? OTHER : value}
        onValueChange={(name) => {
          setOther(name === OTHER);
          onChange(name === OTHER ? "" : name);
        }}
      >
        <SelectTrigger id={id}>
          <SelectValue placeholder="Select a database" />
        </SelectTrigger>
        <SelectContent>
          {[...USUAL, OTHER].map((name) => (
            <SelectItem key={name} value={name}>
              {name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {other && (
        <Input
          autoFocus
          aria-label="Name of the database"
          placeholder="Its name"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </div>
  );
}
