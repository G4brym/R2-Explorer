import { type VariantProps, cva } from "class-variance-authority";
export const buttonVariants = cva(
	"inline-flex shrink-0 items-center justify-center gap-2 rounded-lg text-sm font-medium transition-colors disabled:pointer-events-none disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-ring",
	{
		variants: {
			variant: {
				default: "bg-primary text-primary-foreground hover:opacity-90",
				outline: "border border-border bg-background hover:bg-muted",
				ghost: "hover:bg-muted",
				destructive: "text-destructive hover:bg-destructive/10",
			},
			size: { default: "h-9 px-3", sm: "h-8 px-2", icon: "size-9" },
		},
		defaultVariants: { variant: "default", size: "default" },
	},
);
export type ButtonVariants = VariantProps<typeof buttonVariants>;
export { default as Button } from "./Button.vue";
