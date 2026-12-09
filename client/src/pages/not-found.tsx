import { AlertCircle } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";

export default function NotFound() {
  return (
    <div className="min-h-[calc(100vh-8rem)] w-full flex items-center justify-center bg-transparent p-4">
      <Card className="w-full max-w-md border-slate-200 bg-white shadow-sm rounded-2xl">
        <CardContent className="py-8 px-6 text-center space-y-3">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-red-600 border border-red-100">
            <AlertCircle className="h-6 w-6" />
          </div>
          <h1 className="text-xl font-bold text-slate-900">Erreur 404 - Page introuvable</h1>
        </CardContent>
      </Card>
    </div>
  );
}
