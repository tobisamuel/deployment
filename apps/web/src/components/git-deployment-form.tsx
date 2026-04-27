import { useRef } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { toast } from "sonner";
import { createDeployment, uploadFile } from "#/api/deployments";
import { Button } from "#/components/ui/button";
import { Input } from "#/components/ui/input";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "#/components/ui/field";

const formSchema = z.object({
  ref: z.string().min(1, "Branch or ref is required."),
  url: z.string().url("Enter a valid Git repository URL."),
});

type FormValues = z.infer<typeof formSchema>;

export const GitDeploymentForm = () => {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const form = useForm<FormValues>({
    defaultValues: {
      ref: "main",
      url: "",
    },
    resolver: zodResolver(formSchema),
  });

  const uploadMutation = useMutation({
    mutationFn: uploadFile,
  });

  const createMutation = useMutation({
    mutationFn: createDeployment,
    onError: () => {
      toast.error("Failed to create deployment");
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["deployments"] });

      toast.success("Deployment created", {
        description: `Pipeline started for deployment ${data.deployment.id}`,
      });

      form.reset({ ref: "main", url: "" });

      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    },
  });

  const isPending = createMutation.isPending || uploadMutation.isPending;

  const onSubmitGit = (data: FormValues) => {
    createMutation.mutate({
      ref: data.ref || "main",
      type: "git",
      url: data.url,
    });
  };

  return (
    <form onSubmit={form.handleSubmit(onSubmitGit)}>
      <FieldGroup>
        <Controller
          control={form.control}
          name="url"
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="deploy-git-url">Repository URL</FieldLabel>
              <Input
                {...field}
                aria-invalid={fieldState.invalid}
                autoComplete="off"
                disabled={isPending}
                id="deploy-git-url"
                placeholder="https://github.com/user/repo.git"
              />
              <FieldDescription>The Git repository to build and deploy.</FieldDescription>
              {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
            </Field>
          )}
        />

        <Controller
          control={form.control}
          name="ref"
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="deploy-git-ref">Branch / Ref</FieldLabel>
              <Input
                {...field}
                aria-invalid={fieldState.invalid}
                autoComplete="off"
                disabled={isPending}
                id="deploy-git-ref"
                placeholder="main"
              />
              <FieldDescription>Branch, tag, or commit SHA to deploy.</FieldDescription>
              {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
            </Field>
          )}
        />
      </FieldGroup>

      <div className="mt-4">
        <Button disabled={isPending} type="submit">
          {createMutation.isPending ? "Deploying..." : "Deploy"}
        </Button>
      </div>
    </form>
  );
};
