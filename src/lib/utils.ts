import { createCn } from "cn/config"

// Without this, the merger reads the custom `text-table` size as a color and drops it next to `text-success`.
export const cn = createCn({
  extend: { classGroups: { "font-size": [{ text: ["table"] }] } },
})
